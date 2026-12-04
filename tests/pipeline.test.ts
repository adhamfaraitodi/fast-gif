import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  cleanupFile,
  convertToGif,
  extractTwitterUrls,
  fetchCobaltMp4Url,
  getVideoDuration,
  isValidDuration,
} from "../src/pipeline";

describe("Regex Extraction", () => {
  test("isolates x.com URL surrounded by text", () => {
    const urls = extractTwitterUrls(
      "Check this out! https://x.com/user/status/1234567890 lol"
    );
    expect(urls).toEqual(["https://x.com/user/status/1234567890"]);
  });

  test("isolates twitter.com URL and strips trailing punctuation", () => {
    const urls = extractTwitterUrls(
      "Look (https://twitter.com/jack/status/20?s=20)!"
    );
    expect(urls).toEqual(["https://twitter.com/jack/status/20?s=20"]);
  });

  test("ignores non-twitter messages and lookalike domains", () => {
    expect(
      extractTwitterUrls("hello https://notx.com/user/status/1 https://youtube.com")
    ).toEqual([]);
  });
});

describe("Duration Validation", () => {
  test("accepts durations <= 7s including 6.5 and 7.0", () => {
    expect(isValidDuration(6.5)).toBe(true);
    expect(isValidDuration(7)).toBe(true);
  });

  test("rejects durations > 7s or invalid numbers", () => {
    expect(isValidDuration(7.1)).toBe(false);
    expect(isValidDuration(0)).toBe(false);
    expect(isValidDuration(-1)).toBe(false);
    expect(isValidDuration(Number.NaN)).toBe(false);
  });
});

describe("Cobalt API Extractor", () => {
  test("extracts direct MP4 URL from redirect/tunnel and picker responses", async () => {
    let receivedHeaders: Headers | undefined;
    let receivedBody: Record<string, unknown> | undefined;

    const server = Bun.serve({
      port: 0,
      async fetch(req) {
        receivedHeaders = req.headers;
        receivedBody = (await req.json()) as Record<string, unknown>;
        if (receivedBody.url === "https://x.com/u/status/1") {
          return Response.json({
            status: "redirect",
            url: "https://video.twimg.com/ext/1.mp4",
          });
        }
        if (receivedBody.url === "https://x.com/u/status/2") {
          return Response.json({
            status: "picker",
            picker: [
              { type: "photo", url: "https://pbs.twimg.com/1.jpg" },
              { type: "video", url: "https://video.twimg.com/ext/2.mp4" },
            ],
          });
        }
        return Response.json({ status: "error" }, { status: 400 });
      },
    });

    try {
      const baseUrl = `http://127.0.0.1:${server.port}/`;

      const direct = await fetchCobaltMp4Url("https://x.com/u/status/1", baseUrl);
      expect(direct).toBe("https://video.twimg.com/ext/1.mp4");
      expect(receivedHeaders?.get("accept")).toBe("application/json");
      expect(receivedBody?.convertGif).toBe(false);

      const picked = await fetchCobaltMp4Url("https://x.com/u/status/2", baseUrl);
      expect(picked).toBe("https://video.twimg.com/ext/2.mp4");

      const failed = await fetchCobaltMp4Url("https://x.com/u/status/3", baseUrl);
      expect(failed).toBeNull();
    } finally {
      server.stop(true);
    }
  });
});

describe("FFmpeg & FFprobe Execution", () => {
  const sampleMp4 = join(tmpdir(), `fast-gif-fixture-${ process.pid }.mp4`);
  const expectedGif = join(tmpdir(), `fast-gif-output-${ process.pid }.gif`);

  beforeAll(async () => {
    const proc = Bun.spawn([
      "ffmpeg",
      "-y",
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=c=dodgerblue:s=512x288:d=1.5:r=15",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      sampleMp4,
    ]);
    if ((await proc.exited) !== 0) {
      throw new Error("Failed to generate fixture MP4");
    }
  });

  afterAll(async () => {
    await rm(sampleMp4, { force: true });
    await rm(expectedGif, { force: true });
  });

  test("reads duration via ffprobe, converts MP4 to 256px GIF via ffmpeg, and cleans up", async () => {
    const duration = await getVideoDuration(sampleMp4);
    expect(duration).toBeGreaterThan(1.2);
    expect(duration).toBeLessThanOrEqual(1.8);

    const outPath = await convertToGif(sampleMp4, expectedGif);
    expect(outPath).toBe(expectedGif);
    expect(existsSync(expectedGif)).toBe(true);

    const bytes = await Bun.file(expectedGif).bytes();
    const header = new TextDecoder().decode(bytes.subarray(0, 6));
    const width = bytes[6]! | (bytes[7]! << 8);
    expect(header).toBe("GIF89a");
    expect(width).toBe(256);

    await cleanupFile(expectedGif);
    expect(existsSync(expectedGif)).toBe(false);
  });
});

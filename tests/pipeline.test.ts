import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  cleanupFile,
  convertToGif,
  extractTwitterUrls,
  fetchTwitterMedia,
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

describe("FxTwitter + VxTwitter Media Extractor", () => {
  test("extracts MP4 URL + duration from FxTwitter, falls back to VxTwitter on failure, and ignores photo tweets", async () => {
    let fxUserAgent = "";
    let vxCalls = 0;

    const fxServer = Bun.serve({
      port: 0,
      fetch(req) {
        fxUserAgent = req.headers.get("user-agent") ?? "";
        const { pathname } = new URL(req.url);
        if (pathname === "/i/status/101") {
          return Response.json({
            code: 200,
            tweet: {
              media: {
                videos: [
                  {
                    type: "video",
                    url: "https://video.twimg.com/ext/101.mp4",
                    duration: 5.4,
                  },
                ],
              },
            },
          });
        }
        if (pathname === "/i/status/102") {
          // Photo-only tweet on FxTwitter -> should return null without hitting VxTwitter
          return Response.json({
            code: 200,
            tweet: {
              media: {
                photos: [{ url: "https://pbs.twimg.com/102.jpg" }],
              },
            },
          });
        }
        return new Response("Upstream error", { status: 502 });
      },
    });

    const vxServer = Bun.serve({
      port: 0,
      fetch(req) {
        vxCalls++;
        const { pathname } = new URL(req.url);
        if (pathname === "/i/status/201") {
          return Response.json({
            media_extended: [
              { type: "image", url: "https://pbs.twimg.com/201.jpg" },
              {
                type: "video",
                url: "https://video.twimg.com/ext/201.mp4",
                duration_millis: 6200,
              },
            ],
          });
        }
        if (pathname === "/i/status/202") {
          // Twitter GIF in VxTwitter has duration_millis: 0 -> duration undefined so ffprobe checks it
          return Response.json({
            media_extended: [
              {
                type: "gif",
                url: "https://video.twimg.com/tweet_video/202.mp4",
                duration_millis: 0,
              },
            ],
          });
        }
        return Response.json({}, { status: 404 });
      },
    });

    try {
      const endpoints = {
        fxBaseUrl: `http://127.0.0.1:${fxServer.port}`,
        vxBaseUrl: `http://127.0.0.1:${vxServer.port}`,
      };

      const fxHit = await fetchTwitterMedia(
        "https://x.com/someone/status/101?s=20",
        endpoints
      );
      expect(fxHit).toEqual({
        url: "https://video.twimg.com/ext/101.mp4",
        duration: 5.4,
      });
      expect(fxUserAgent).toContain("fast-gif");
      expect(vxCalls).toBe(0);

      const photoOnly = await fetchTwitterMedia(
        "https://x.com/someone/status/102",
        endpoints
      );
      expect(photoOnly).toBeNull();
      expect(vxCalls).toBe(0);

      const vxFallback = await fetchTwitterMedia(
        "https://twitter.com/someone/status/201",
        endpoints
      );
      expect(vxFallback).toEqual({
        url: "https://video.twimg.com/ext/201.mp4",
        duration: 6.2,
      });
      expect(vxCalls).toBe(1);

      const vxGif = await fetchTwitterMedia(
        "https://x.com/i/status/202",
        endpoints
      );
      expect(vxGif).toEqual({
        url: "https://video.twimg.com/tweet_video/202.mp4",
        duration: undefined,
      });

      const invalidUrl = await fetchTwitterMedia(
        "https://x.com/home",
        endpoints
      );
      expect(invalidUrl).toBeNull();
    } finally {
      fxServer.stop(true);
      vxServer.stop(true);
    }
  });
});

describe("FFmpeg & FFprobe Execution", () => {
  const sampleMp4 = join(tmpdir(), `fast-gif-fixture-${process.pid}.mp4`);
  const expectedGif = join(tmpdir(), `fast-gif-output-${process.pid}.gif`);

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

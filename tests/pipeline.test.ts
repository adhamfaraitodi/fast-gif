import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  cleanupFile,
  convertToGif,
  downloadDirectGif,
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
  test("extracts video, GIF (including empty videos[] & quoted tweet), and falls back to VxTwitter", async () => {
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
          return Response.json({
            code: 200,
            tweet: {
              media: {
                photos: [{ url: "https://pbs.twimg.com/102.jpg" }],
              },
            },
          });
        }
        if (pathname === "/i/status/103") {
          // GIF only present in media.all while media.videos is []
          return Response.json({
            code: 200,
            tweet: {
              media: {
                videos: [],
                all: [
                  {
                    type: "gif",
                    url: "https://video.twimg.com/tweet_video/AbC123.mp4",
                    duration: 0,
                  },
                ],
              },
            },
          });
        }
        if (pathname === "/i/status/104") {
          // Quoted tweet containing a GIF
          return Response.json({
            code: 200,
            tweet: {
              quote: {
                media: {
                  videos: [
                    {
                      type: "gif",
                      url: "https://video.twimg.com/tweet_video/QtGif99.mp4",
                      duration: 0,
                    },
                  ],
                },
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
          // VxTwitter may label Twitter GIFs as type:"video" with /tweet_video/ URL and duration_millis:0
          return Response.json({
            media_extended: [
              {
                type: "video",
                url: "https://video.twimg.com/tweet_video/VxGif202.mp4",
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
        gifBaseUrl: "https://gif.fxtwitter.com",
      };

      const fxHit = await fetchTwitterMedia(
        "https://x.com/someone/status/101?s=20",
        endpoints
      );
      expect(fxHit).toEqual({
        url: "https://video.twimg.com/ext/101.mp4",
        duration: 5.4,
        isGif: false,
        gifUrl: undefined,
      });
      expect(fxUserAgent).toContain("fast-gif");
      expect(vxCalls).toBe(0);

      const photoOnly = await fetchTwitterMedia(
        "https://x.com/someone/status/102",
        endpoints
      );
      expect(photoOnly).toBeNull();
      expect(vxCalls).toBe(0);

      const fxGif = await fetchTwitterMedia(
        "https://x.com/someone/status/103",
        endpoints
      );
      expect(fxGif).toEqual({
        url: "https://video.twimg.com/tweet_video/AbC123.mp4",
        duration: undefined,
        isGif: true,
        gifUrl: "https://gif.fxtwitter.com/tweet_video/AbC123.gif",
      });

      const quotedGif = await fetchTwitterMedia(
        "https://x.com/someone/status/104",
        endpoints
      );
      expect(quotedGif).toEqual({
        url: "https://video.twimg.com/tweet_video/QtGif99.mp4",
        duration: undefined,
        isGif: true,
        gifUrl: "https://gif.fxtwitter.com/tweet_video/QtGif99.gif",
      });

      const vxFallback = await fetchTwitterMedia(
        "https://twitter.com/someone/status/201",
        endpoints
      );
      expect(vxFallback).toEqual({
        url: "https://video.twimg.com/ext/201.mp4",
        duration: 6.2,
        isGif: false,
        gifUrl: undefined,
      });
      expect(vxCalls).toBe(1);

      const vxGif = await fetchTwitterMedia(
        "https://x.com/i/status/202",
        endpoints
      );
      expect(vxGif).toEqual({
        url: "https://video.twimg.com/tweet_video/VxGif202.mp4",
        duration: undefined,
        isGif: true,
        gifUrl: "https://gif.fxtwitter.com/tweet_video/VxGif202.gif",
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

describe("Direct GIF Download & Size Check", () => {
  test("downloads valid GIF within size limit, rejects oversized GIFs, and handles non-GIF/errors", async () => {
    const validGifBytes = new Uint8Array([
      0x47, 0x49, 0x46, 0x38, 0x39, 0x61, // GIF89a
      0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x3b,
    ]);
    const bigGifBytes = new Uint8Array(2048);
    bigGifBytes.set(validGifBytes);

    const server = Bun.serve({
      port: 0,
      fetch(req) {
        const { pathname } = new URL(req.url);
        if (pathname === "/ok.gif") {
          return new Response(validGifBytes, {
            headers: { "Content-Type": "image/gif" },
          });
        }
        if (pathname === "/too-big.gif") {
          return new Response(bigGifBytes, {
            headers: { "Content-Type": "image/gif" },
          });
        }
        if (pathname === "/not-a-gif.gif") {
          return new Response("<html>error</html>", {
            headers: { "Content-Type": "text/html" },
          });
        }
        return new Response("Not found", { status: 404 });
      },
    });

    try {
      const base = `http://127.0.0.1:${server.port}`;

      const ok = await downloadDirectGif(`${base}/ok.gif`, 1024);
      expect(ok.status).toBe("ok");
      if (ok.status === "ok") {
        expect(existsSync(ok.path)).toBe(true);
        expect(Bun.file(ok.path).size).toBe(validGifBytes.length);
        await cleanupFile(ok.path);
      }

      const tooBig = await downloadDirectGif(`${base}/too-big.gif`, 1024);
      expect(tooBig).toEqual({ status: "too_large" });

      const notGif = await downloadDirectGif(`${base}/not-a-gif.gif`, 1024);
      expect(notGif).toEqual({ status: "unavailable" });

      const missing = await downloadDirectGif(`${base}/missing.gif`, 1024);
      expect(missing).toEqual({ status: "unavailable" });
    } finally {
      server.stop(true);
    }
  });
});

describe("FFmpeg & FFprobe Execution", () => {
  const sampleMp4 = join(tmpdir(), `fast-gif-fixture-${process.pid}.mp4`);
  const narrowMp4 = join(tmpdir(), `fast-gif-narrow-${process.pid}.mp4`);
  const expectedGif = join(tmpdir(), `fast-gif-output-${process.pid}.gif`);
  const narrowGif = join(tmpdir(), `fast-gif-narrow-out-${process.pid}.gif`);

  beforeAll(async () => {
    const gen = async (size: string, out: string) => {
      const proc = Bun.spawn([
        "ffmpeg",
        "-y",
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        `color=c=black:s=${size}:d=1.5:r=15`,
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        out,
      ]);
      if ((await proc.exited) !== 0) {
        throw new Error(`Failed to generate fixture MP4 (${size})`);
      }
    };
    await Promise.all([
      gen("512x288", sampleMp4),
      gen("120x90", narrowMp4),
    ]);
  });

  afterAll(async () => {
    await rm(sampleMp4, { force: true });
    await rm(narrowMp4, { force: true });
    await rm(expectedGif, { force: true });
    await rm(narrowGif, { force: true });
  });

  test("reads duration via ffprobe, converts MP4 to max-160px palette GIF via ffmpeg, and cleans up", async () => {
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
    expect(width).toBe(160);

    await cleanupFile(expectedGif);
    expect(existsSync(expectedGif)).toBe(false);
  });

  test("does not upscale videos narrower than 160px", async () => {
    await convertToGif(narrowMp4, narrowGif);
    const bytes = await Bun.file(narrowGif).bytes();
    const width = bytes[6]! | (bytes[7]! << 8);
    expect(width).toBe(120);
    await cleanupFile(narrowGif);
  });
});

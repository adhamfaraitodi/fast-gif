import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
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
      "Look (https://twitter.com/jack/status/20?s=20)!,;"
    );
    expect(urls).toEqual(["https://twitter.com/jack/status/20?s=20"]);
  });

  test("handles www., mobile., http://, Discord spoilers ||url||, and <url> suppression", () => {
    const text = [
      "<http://www.twitter.com/a/status/1>",
      "||https://mobile.x.com/b/statuses/2||",
      "[link](https://x.com/c/status/3)",
    ].join(" ");
    expect(extractTwitterUrls(text)).toEqual([
      "http://www.twitter.com/a/status/1",
      "https://mobile.x.com/b/statuses/2",
      "https://x.com/c/status/3",
    ]);
  });

  test("deduplicates identical URLs while preserving order of distinct URLs", () => {
    const text =
      "https://x.com/u/status/1 https://x.com/u/status/2 https://x.com/u/status/1!";
    expect(extractTwitterUrls(text)).toEqual([
      "https://x.com/u/status/1",
      "https://x.com/u/status/2",
    ]);
  });

  test("ignores non-twitter messages, empty strings, and lookalike domains", () => {
    expect(extractTwitterUrls("")).toEqual([]);
    expect(
      extractTwitterUrls(
        "hello https://notx.com/user/status/1 https://fxtwitter.com/u/status/2 https://youtube.com"
      )
    ).toEqual([]);
  });
});

describe("Duration Validation (<= 20s input)", () => {
  test("accepts positive durations up to exact 20.0s boundary", () => {
    expect(isValidDuration(0.05)).toBe(true);
    expect(isValidDuration(6.5)).toBe(true);
    expect(isValidDuration(7.0)).toBe(true);
    expect(isValidDuration(19.999)).toBe(true);
    expect(isValidDuration(20)).toBe(true);
  });

  test("rejects > 20s, zero, negative, NaN, and Infinity", () => {
    expect(isValidDuration(20.001)).toBe(false);
    expect(isValidDuration(20.1)).toBe(false);
    expect(isValidDuration(120)).toBe(false);
    expect(isValidDuration(0)).toBe(false);
    expect(isValidDuration(-0)).toBe(false);
    expect(isValidDuration(-1)).toBe(false);
    expect(isValidDuration(Number.NaN)).toBe(false);
    expect(isValidDuration(Number.POSITIVE_INFINITY)).toBe(false);
    expect(isValidDuration(Number.NEGATIVE_INFINITY)).toBe(false);
  });
});

describe("FxTwitter + VxTwitter Multi-Asset Media Extractor", () => {
  test("extracts single & multiple assets (deduplicated), GIFs, quoted tweets, and VxTwitter fallback", async () => {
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
                    duration: 14.5,
                  },
                ],
              },
              // Quote also has media, but main tweet media must win without mixing quote media
              quote: {
                media: {
                  videos: [
                    {
                      type: "video",
                      url: "https://video.twimg.com/ext/should_not_include.mp4",
                      duration: 3.0,
                    },
                  ],
                },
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
          return Response.json({
            code: 200,
            tweet: {
              media: {
                all: [
                  {
                    type: "video",
                    url: "https://video.twimg.com/ext/multi1.mp4",
                    duration: 12.0,
                  },
                  {
                    type: "photo",
                    url: "https://pbs.twimg.com/photo_mid.jpg",
                  },
                  {
                    type: "gif",
                    url: "https://video.twimg.com/tweet_video/AbC123.mp4",
                    duration: 0,
                  },
                ],
                videos: [
                  {
                    type: "video",
                    url: "https://video.twimg.com/ext/multi1.mp4",
                    duration: 12.0,
                  },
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
        if (pathname === "/i/status/105") {
          // Security check: unsafe non-http protocols must be rejected
          return Response.json({
            code: 200,
            tweet: {
              media: {
                videos: [
                  { type: "video", url: "file:///etc/passwd", duration: 4 },
                  { type: "video", url: "javascript:alert(1)", duration: 4 },
                ],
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
                url: "https://video.twimg.com/ext/201a.mp4",
                duration_millis: 6200,
              },
              {
                type: "video",
                url: "https://video.twimg.com/tweet_video/VxGif201b.mp4",
                duration_millis: 0,
              },
            ],
          });
        }
        if (pathname === "/i/status/202") {
          // VxTwitter quoted tweet fallback (qrt.media_extended)
          return Response.json({
            media_extended: [],
            qrt: {
              media_extended: [
                {
                  type: "animated_gif",
                  url: "https://gif.fxtwitter.com/custom/already.gif",
                  duration_millis: 0,
                },
              ],
            },
          });
        }
        if (pathname === "/i/status/203") {
          // VxTwitter sometimes returns HTTP 200 HTML error page on deleted tweets
          return new Response("<!DOCTYPE html><html><body>Error</body></html>", {
            status: 200,
            headers: { "Content-Type": "text/html" },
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

      // Main tweet media wins over quoted tweet media; supports /statuses/ plural
      const fxHit = await fetchTwitterMedia(
        "https://x.com/someone/statuses/101?s=20",
        endpoints
      );
      expect(fxHit).toEqual([
        {
          url: "https://video.twimg.com/ext/101.mp4",
          duration: 14.5,
          isGif: false,
          gifUrl: undefined,
        },
      ]);
      expect(fxUserAgent).toContain("fast-gif");
      expect(vxCalls).toBe(0);

      const photoOnly = await fetchTwitterMedia(
        "https://x.com/someone/status/102",
        endpoints
      );
      expect(photoOnly).toEqual([]);
      expect(vxCalls).toBe(0);

      const fxMulti = await fetchTwitterMedia(
        "https://x.com/someone/status/103",
        endpoints
      );
      expect(fxMulti).toEqual([
        {
          url: "https://video.twimg.com/ext/multi1.mp4",
          duration: 12.0,
          isGif: false,
          gifUrl: undefined,
        },
        {
          url: "https://video.twimg.com/tweet_video/AbC123.mp4",
          duration: undefined,
          isGif: true,
          gifUrl: "https://gif.fxtwitter.com/tweet_video/AbC123.gif",
        },
      ]);

      const quotedGif = await fetchTwitterMedia(
        "https://x.com/someone/status/104",
        endpoints
      );
      expect(quotedGif).toEqual([
        {
          url: "https://video.twimg.com/tweet_video/QtGif99.mp4",
          duration: undefined,
          isGif: true,
          gifUrl: "https://gif.fxtwitter.com/tweet_video/QtGif99.gif",
        },
      ]);

      const unsafeUrls = await fetchTwitterMedia(
        "https://x.com/someone/status/105",
        endpoints
      );
      expect(unsafeUrls).toEqual([]);

      const vxFallbackMulti = await fetchTwitterMedia(
        "https://twitter.com/someone/status/201",
        endpoints
      );
      expect(vxFallbackMulti).toEqual([
        {
          url: "https://video.twimg.com/ext/201a.mp4",
          duration: 6.2,
          isGif: false,
          gifUrl: undefined,
        },
        {
          url: "https://video.twimg.com/tweet_video/VxGif201b.mp4",
          duration: undefined,
          isGif: true,
          gifUrl: "https://gif.fxtwitter.com/tweet_video/VxGif201b.gif",
        },
      ]);
      expect(vxCalls).toBe(1);

      const vxQrtGif = await fetchTwitterMedia(
        "https://x.com/someone/status/202",
        endpoints
      );
      expect(vxQrtGif).toEqual([
        {
          url: "https://gif.fxtwitter.com/custom/already.gif",
          duration: undefined,
          isGif: true,
          gifUrl: "https://gif.fxtwitter.com/custom/already.gif",
        },
      ]);

      const vxHtmlError = await fetchTwitterMedia(
        "https://x.com/someone/status/203",
        endpoints
      );
      expect(vxHtmlError).toEqual([]);

      const both404 = await fetchTwitterMedia(
        "https://x.com/someone/status/999999",
        endpoints
      );
      expect(both404).toEqual([]);

      const invalidUrl = await fetchTwitterMedia(
        "https://x.com/home",
        endpoints
      );
      expect(invalidUrl).toEqual([]);
    } finally {
      fxServer.stop(true);
      vxServer.stop(true);
    }
  });
});

describe("Direct GIF Download & Size Check", () => {
  test("accepts GIF89a & GIF87a, aborts oversized Content-Length and chunked streams, and rejects tiny/non-GIF payloads", async () => {
    const gif89a = new Uint8Array([
      0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00,
    ]);
    const gif87a = new Uint8Array([
      0x47, 0x49, 0x46, 0x38, 0x37, 0x61, 0x01, 0x00, 0x01, 0x00,
    ]);
    const bigGifBytes = new Uint8Array(2048);
    bigGifBytes.set(gif89a);

    const server = Bun.serve({
      port: 0,
      fetch(req) {
        const { pathname } = new URL(req.url);
        if (pathname === "/ok89.gif") {
          return new Response(gif89a, { headers: { "Content-Type": "image/gif" } });
        }
        if (pathname === "/ok87.gif") {
          return new Response(gif87a, { headers: { "Content-Type": "image/gif" } });
        }
        if (pathname === "/too-big-header.gif") {
          return new Response(bigGifBytes, {
            headers: { "Content-Type": "image/gif", "Content-Length": "2048" },
          });
        }
        if (pathname === "/too-big-stream.gif") {
          // Streamed without Content-Length to test streaming byte-counter abort
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(gif89a);
              controller.enqueue(new Uint8Array(1500));
              controller.close();
            },
          });
          return new Response(stream, { headers: { "Content-Type": "image/gif" } });
        }
        if (pathname === "/tiny.gif") {
          return new Response(new Uint8Array([0x47, 0x49, 0x46])); // < 6 bytes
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

      const ok89 = await downloadDirectGif(`${base}/ok89.gif`, 1024);
      expect(ok89.status).toBe("ok");
      if (ok89.status === "ok") {
        expect(Bun.file(ok89.path).size).toBe(gif89a.length);
        await cleanupFile(ok89.path);
      }

      const ok87 = await downloadDirectGif(`${base}/ok87.gif`, 1024);
      expect(ok87.status).toBe("ok");
      if (ok87.status === "ok") {
        await cleanupFile(ok87.path);
      }

      expect(await downloadDirectGif(`${base}/too-big-header.gif`, 1024)).toEqual({
        status: "too_large",
      });
      expect(await downloadDirectGif(`${base}/too-big-stream.gif`, 1024)).toEqual({
        status: "too_large",
      });
      expect(await downloadDirectGif(`${base}/tiny.gif`, 1024)).toEqual({
        status: "unavailable",
      });
      expect(await downloadDirectGif(`${base}/not-a-gif.gif`, 1024)).toEqual({
        status: "unavailable",
      });
      expect(await downloadDirectGif(`${base}/missing.gif`, 1024)).toEqual({
        status: "unavailable",
      });
    } finally {
      server.stop(true);
    }
  });
});

describe("FFmpeg & FFprobe Execution (Auto-Trim, Width & Error Handling)", () => {
  const sampleMp4 = join(tmpdir(), `fast-gif-fixture-${process.pid}.mp4`);
  const narrowMp4 = join(tmpdir(), `fast-gif-narrow-${process.pid}.mp4`);
  const long12sMp4 = join(tmpdir(), `fast-gif-12s-${process.pid}.mp4`);
  const corruptMp4 = join(tmpdir(), `fast-gif-corrupt-${process.pid}.mp4`);
  const expectedGif = join(tmpdir(), `fast-gif-output-${process.pid}.gif`);
  const narrowGif = join(tmpdir(), `fast-gif-narrow-out-${process.pid}.gif`);
  const trimmedGif = join(tmpdir(), `fast-gif-trimmed-out-${process.pid}.gif`);
  const failedGif = join(tmpdir(), `fast-gif-failed-out-${process.pid}.gif`);

  beforeAll(async () => {
    const gen = async (size: string, duration: number, out: string) => {
      const proc = Bun.spawn([
        "ffmpeg",
        "-y",
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        `color=c=black:s=${size}:d=${duration}:r=15`,
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-pix_fmt",
        "yuv420p",
        out,
      ]);
      if ((await proc.exited) !== 0) {
        throw new Error(`Failed to generate fixture MP4 (${size}, ${duration}s)`);
      }
    };
    await Promise.all([
      gen("512x288", 1.5, sampleMp4),
      gen("120x90", 1.5, narrowMp4),
      gen("320x180", 12, long12sMp4),
      writeFile(corruptMp4, "not valid mp4 bytes"),
    ]);
  });

  afterAll(async () => {
    await Promise.all(
      [
        sampleMp4,
        narrowMp4,
        long12sMp4,
        corruptMp4,
        expectedGif,
        narrowGif,
        trimmedGif,
        failedGif,
      ].map((p) => rm(p, { force: true }))
    );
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
    // Idempotent second cleanup on missing file must not throw
    await cleanupFile(expectedGif);
  });

  test("does not upscale videos narrower than 160px", async () => {
    await convertToGif(narrowMp4, narrowGif);
    const bytes = await Bun.file(narrowGif).bytes();
    const width = bytes[6]! | (bytes[7]! << 8);
    expect(width).toBe(120);
    await cleanupFile(narrowGif);
  });

  test("auto-trims a 12s video to only the first 7 seconds in output GIF", async () => {
    const inputDuration = await getVideoDuration(long12sMp4);
    expect(inputDuration).toBeGreaterThan(11.5);
    expect(isValidDuration(inputDuration)).toBe(true);

    await convertToGif(long12sMp4, trimmedGif);
    const outputDuration = await getVideoDuration(trimmedGif);
    expect(outputDuration).toBeGreaterThanOrEqual(6.8);
    expect(outputDuration).toBeLessThanOrEqual(7.2);
    await cleanupFile(trimmedGif);
  });

  test("throws clean errors on corrupt/missing media and deletes partial output file", async () => {
    await expect(getVideoDuration(corruptMp4)).rejects.toThrow("ffprobe failed");
    await expect(convertToGif(corruptMp4, failedGif)).rejects.toThrow(
      "ffmpeg failed"
    );
    expect(existsSync(failedGif)).toBe(false);
  });
});

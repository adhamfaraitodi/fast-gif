import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  cleanupFile,
  convertImageToGif,
  convertToGif,
  downloadDirectGif,
  extractSupportedUrls,
  extractTwitterUrls,
  fetchMediaFromUrl,
  fetchTikTokMedia,
  fetchTenorOrKlipyMedia,
  fetchTwitterMedia,
  getVideoDuration,
  isValidDuration,
} from "../src/pipeline";

describe("URL Regex Extraction (Twitter/X, TikTok, Tenor, Klipy)", () => {
  test("isolates Twitter/X, TikTok, Tenor, and Klipy URLs surrounded by text", () => {
    const text = [
      "Check https://x.com/user/status/123!",
      "and https://vt.tiktok.com/ZSYabc123/",
      "plus (https://tenor.com/view/anime-goku-gif-8246706)!",
      "and ||https://klipy.com/gifs/begone-witch||",
      "direct https://media1.tenor.com/m/abcAAAAC/cat.gif",
      "klipy-cdn <https://static2.klipy.com/ii/hash/93/b8/id.gif>",
    ].join(" ");

    expect(extractSupportedUrls(text)).toEqual([
      "https://x.com/user/status/123",
      "https://vt.tiktok.com/ZSYabc123/",
      "https://tenor.com/view/anime-goku-gif-8246706",
      "https://klipy.com/gifs/begone-witch",
      "https://media1.tenor.com/m/abcAAAAC/cat.gif",
      "https://static2.klipy.com/ii/hash/93/b8/id.gif",
    ]);
  });

  test("extractTwitterUrls still works & ignores unsupported or lookalike domains", () => {
    expect(
      extractTwitterUrls("Look (https://twitter.com/jack/status/20?s=20)!,;")
    ).toEqual(["https://twitter.com/jack/status/20?s=20"]);

    expect(extractSupportedUrls("")).toEqual([]);
    expect(
      extractSupportedUrls(
        "hello https://notx.com/a https://klipy.ai/crm https://youtube.com/watch?v=1"
      )
    ).toEqual([]);
  });

  test("deduplicates identical URLs while preserving order", () => {
    const text =
      "https://vm.tiktok.com/abc https://klipy.com/gifs/cat https://vm.tiktok.com/abc!";
    expect(extractSupportedUrls(text)).toEqual([
      "https://vm.tiktok.com/abc",
      "https://klipy.com/gifs/cat",
    ]);
  });
});

describe("Duration Validation (<= 25s input)", () => {
  test("accepts positive durations up to exact 25.0s boundary", () => {
    expect(isValidDuration(0.05)).toBe(true);
    expect(isValidDuration(8.0)).toBe(true);
    expect(isValidDuration(20.0)).toBe(true);
    expect(isValidDuration(24.999)).toBe(true);
    expect(isValidDuration(25)).toBe(true);
  });

  test("rejects > 25s, zero, negative, NaN, and Infinity", () => {
    expect(isValidDuration(25.001)).toBe(false);
    expect(isValidDuration(25.1)).toBe(false);
    expect(isValidDuration(120)).toBe(false);
    expect(isValidDuration(0)).toBe(false);
    expect(isValidDuration(-0)).toBe(false);
    expect(isValidDuration(-1)).toBe(false);
    expect(isValidDuration(Number.NaN)).toBe(false);
    expect(isValidDuration(Number.POSITIVE_INFINITY)).toBe(false);
    expect(isValidDuration(Number.NEGATIVE_INFINITY)).toBe(false);
  });
});

describe("FxTwitter + VxTwitter Multi-Asset Extractor (Video, GIF & Static Image)", () => {
  test("extracts videos, GIFs, and static photos (deduplicated), quoted tweets, and VxTwitter fallback", async () => {
    let vxCalls = 0;

    const fxServer = Bun.serve({
      port: 0,
      fetch(req) {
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
                    duration: 22.5,
                  },
                ],
              },
              quote: {
                media: {
                  photos: [{ type: "photo", url: "https://pbs.twimg.com/q.jpg" }],
                },
              },
            },
          });
        }
        if (pathname === "/i/status/102") {
          // Photo-only tweet -> now extracted as static image asset!
          return Response.json({
            code: 200,
            tweet: {
              media: {
                photos: [
                  { type: "photo", url: "https://pbs.twimg.com/media/img102.jpg" },
                ],
              },
            },
          });
        }
        if (pathname === "/i/status/103") {
          // Mixed multi-asset post: video + photo + GIF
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
                    url: "https://pbs.twimg.com/media/photo_mid.png",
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
                photos: [
                  {
                    type: "photo",
                    url: "https://pbs.twimg.com/media/photo_mid.png",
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
                  photos: [
                    { type: "photo", url: "https://pbs.twimg.com/media/qt_pic.jpg" },
                  ],
                },
              },
            },
          });
        }
        if (pathname === "/i/status/105") {
          return Response.json({
            code: 200,
            tweet: {
              media: {
                videos: [{ type: "video", url: "file:///etc/passwd", duration: 4 }],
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
              { type: "image", url: "https://pbs.twimg.com/media/201.jpg" },
              {
                type: "video",
                url: "https://video.twimg.com/ext/201a.mp4",
                duration_millis: 18200,
              },
              {
                type: "video",
                url: "https://video.twimg.com/tweet_video/VxGif201b.mp4",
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

      expect(
        await fetchTwitterMedia("https://x.com/u/statuses/101?s=20", endpoints)
      ).toEqual([
        {
          url: "https://video.twimg.com/ext/101.mp4",
          duration: 22.5,
          isGif: false,
          isImage: false,
          gifUrl: undefined,
        },
      ]);

      expect(
        await fetchTwitterMedia("https://x.com/u/status/102", endpoints)
      ).toEqual([
        {
          url: "https://pbs.twimg.com/media/img102.jpg",
          duration: undefined,
          isGif: false,
          isImage: true,
          gifUrl: undefined,
        },
      ]);
      expect(vxCalls).toBe(0);

      expect(
        await fetchTwitterMedia("https://x.com/u/status/103", endpoints)
      ).toEqual([
        {
          url: "https://video.twimg.com/ext/multi1.mp4",
          duration: 12.0,
          isGif: false,
          isImage: false,
          gifUrl: undefined,
        },
        {
          url: "https://pbs.twimg.com/media/photo_mid.png",
          duration: undefined,
          isGif: false,
          isImage: true,
          gifUrl: undefined,
        },
        {
          url: "https://video.twimg.com/tweet_video/AbC123.mp4",
          duration: undefined,
          isGif: true,
          isImage: false,
          gifUrl: "https://gif.fxtwitter.com/tweet_video/AbC123.gif",
        },
      ]);

      expect(
        await fetchTwitterMedia("https://x.com/u/status/104", endpoints)
      ).toEqual([
        {
          url: "https://pbs.twimg.com/media/qt_pic.jpg",
          duration: undefined,
          isGif: false,
          isImage: true,
          gifUrl: undefined,
        },
      ]);

      expect(
        await fetchTwitterMedia("https://x.com/u/status/105", endpoints)
      ).toEqual([]);

      expect(
        await fetchTwitterMedia("https://twitter.com/u/status/201", endpoints)
      ).toEqual([
        {
          url: "https://pbs.twimg.com/media/201.jpg",
          duration: undefined,
          isGif: false,
          isImage: true,
          gifUrl: undefined,
        },
        {
          url: "https://video.twimg.com/ext/201a.mp4",
          duration: 18.2,
          isGif: false,
          isImage: false,
          gifUrl: undefined,
        },
        {
          url: "https://video.twimg.com/tweet_video/VxGif201b.mp4",
          duration: undefined,
          isGif: true,
          isImage: false,
          gifUrl: "https://gif.fxtwitter.com/tweet_video/VxGif201b.gif",
        },
      ]);
      expect(vxCalls).toBe(1);
    } finally {
      fxServer.stop(true);
      vxServer.stop(true);
    }
  });
});

describe("TikTok, Tenor & Klipy Extractors + Unified Router", () => {
  test("extracts TikTok video & photo-carousel slides via TikWM", async () => {
    const tikServer = Bun.serve({
      port: 0,
      fetch(req) {
        const target = new URL(req.url).searchParams.get("url") ?? "";
        if (target.includes("vid1")) {
          return Response.json({
            code: 0,
            data: {
              play: "https://v16m.tiktokcdn.com/video1.mp4",
              duration: 21,
            },
          });
        }
        if (target.includes("slides")) {
          return Response.json({
            code: 0,
            data: {
              images: [
                "https://p16.tiktokcdn.com/slide1.jpeg",
                "https://p16.tiktokcdn.com/slide2.jpeg",
              ],
              duration: 0,
            },
          });
        }
        return Response.json({ code: -1, msg: "invalid" });
      },
    });

    try {
      const tikApi = `http://127.0.0.1:${tikServer.port}/api/`;

      expect(
        await fetchTikTokMedia("https://vt.tiktok.com/vid1/", tikApi)
      ).toEqual([
        {
          url: "https://v16m.tiktokcdn.com/video1.mp4",
          duration: 21,
          isGif: false,
          isImage: false,
        },
      ]);

      expect(
        await fetchTikTokMedia("https://www.tiktok.com/@u/photo/slides", tikApi)
      ).toEqual([
        {
          url: "https://p16.tiktokcdn.com/slide1.jpeg",
          isGif: false,
          isImage: true,
        },
        {
          url: "https://p16.tiktokcdn.com/slide2.jpeg",
          isGif: false,
          isImage: true,
        },
      ]);

      expect(
        await fetchTikTokMedia("https://vt.tiktok.com/fail/", tikApi)
      ).toEqual([]);
    } finally {
      tikServer.stop(true);
    }
  });

  test("extracts direct GIF + MP4 fallback from Tenor & Klipy share pages and direct CDN links", async () => {
    let seenUa = "";
    const shareServer = Bun.serve({
      port: 0,
      fetch(req) {
        seenUa = req.headers.get("user-agent") ?? "";
        const { pathname } = new URL(req.url);
        if (pathname === "/view/goku-123") {
          return new Response(
            `<html><head>
              <meta property="og:image" content="https://media1.tenor.com/m/XfrAAAAC/anime-goku.gif">
              <meta property="og:video" content="https://media.tenor.com/XfrAAAPo/anime-goku.mp4">
            </head></html>`,
            { headers: { "Content-Type": "text/html" } }
          );
        }
        if (pathname === "/gifs/begone-witch") {
          return new Response(
            `<html><head>
              <meta property="og:image" content="https://static2.klipy.com/ii/hash/93/b8/preview.webp"/>
              <meta property="og:image" content="https://static2.klipy.com/ii/hash/93/b8/anim.gif"/>
              <meta property="og:video:url" content="https://static2.klipy.com/ii/hash/93/b8/anim.mp4"/>
            </head></html>`,
            { headers: { "Content-Type": "text/html" } }
          );
        }
        return new Response("Not found", { status: 404 });
      },
    });

    try {
      const base = `http://127.0.0.1:${shareServer.port}`;

      // Direct CDN GIF URL -> zero HTML scrape needed
      expect(
        await fetchMediaFromUrl("https://media1.tenor.com/m/abcAAAAC/cat.gif")
      ).toEqual([
        {
          url: "https://media1.tenor.com/m/abcAAAAC/cat.gif",
          isGif: true,
          isImage: false,
          gifUrl: "https://media1.tenor.com/m/abcAAAAC/cat.gif",
        },
      ]);

      expect(
        await fetchMediaFromUrl(
          "https://static2.klipy.com/ii/9ed012/93/b8/clip.gif"
        )
      ).toEqual([
        {
          url: "https://static2.klipy.com/ii/9ed012/93/b8/clip.gif",
          isGif: true,
          isImage: false,
          gifUrl: "https://static2.klipy.com/ii/9ed012/93/b8/clip.gif",
        },
      ]);

      // Share page HTML resolution (uses Discordbot UA so Klipy returns 200 + OG tags)
      const tenorShare = await fetchTenorOrKlipyMedia(`${base}/view/goku-123`);
      expect(seenUa).toContain("Discordbot");
      expect(tenorShare).toEqual([
        {
          url: "https://media.tenor.com/XfrAAAPo/anime-goku.mp4",
          isGif: true,
          isImage: false,
          gifUrl: "https://media1.tenor.com/m/XfrAAAAC/anime-goku.gif",
        },
      ]);

      const klipyShare = await fetchTenorOrKlipyMedia(
        `${base}/gifs/begone-witch`
      );
      expect(klipyShare).toEqual([
        {
          url: "https://static2.klipy.com/ii/hash/93/b8/anim.mp4",
          isGif: true,
          isImage: false,
          gifUrl: "https://static2.klipy.com/ii/hash/93/b8/anim.gif",
        },
      ]);

      expect(await fetchTenorOrKlipyMedia(`${base}/missing`)).toEqual([]);
    } finally {
      shareServer.stop(true);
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
          return new Response(new Uint8Array([0x47, 0x49, 0x46]));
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
      if (ok89.status === "ok") await cleanupFile(ok89.path);

      const ok87 = await downloadDirectGif(`${base}/ok87.gif`, 1024);
      expect(ok87.status).toBe("ok");
      if (ok87.status === "ok") await cleanupFile(ok87.path);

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

describe("FFmpeg Execution (8s Auto-Trim, Static 1-Frame GIF, Width & Errors)", () => {
  const sampleMp4 = join(tmpdir(), `fast-gif-fixture-${process.pid}.mp4`);
  const narrowMp4 = join(tmpdir(), `fast-gif-narrow-${process.pid}.mp4`);
  const long14sMp4 = join(tmpdir(), `fast-gif-14s-${process.pid}.mp4`);
  const staticJpg = join(tmpdir(), `fast-gif-static-${process.pid}.jpg`);
  const corruptMp4 = join(tmpdir(), `fast-gif-corrupt-${process.pid}.mp4`);
  const expectedGif = join(tmpdir(), `fast-gif-output-${process.pid}.gif`);
  const narrowGif = join(tmpdir(), `fast-gif-narrow-out-${process.pid}.gif`);
  const trimmedGif = join(tmpdir(), `fast-gif-trimmed-out-${process.pid}.gif`);
  const staticOutGif = join(tmpdir(), `fast-gif-static-out-${process.pid}.gif`);
  const failedGif = join(tmpdir(), `fast-gif-failed-out-${process.pid}.gif`);

  beforeAll(async () => {
    const genVideo = async (size: string, duration: number, out: string) => {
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
    const genImage = async () => {
      const proc = Bun.spawn([
        "ffmpeg",
        "-y",
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "testsrc=duration=0.1:size=800x600:rate=1",
        "-frames:v",
        "1",
        staticJpg,
      ]);
      if ((await proc.exited) !== 0) {
        throw new Error("Failed to generate fixture JPG");
      }
    };
    await Promise.all([
      genVideo("512x288", 1.5, sampleMp4),
      genVideo("120x90", 1.5, narrowMp4),
      genVideo("320x180", 14, long14sMp4),
      genImage(),
      writeFile(corruptMp4, "not valid media bytes"),
    ]);
  });

  afterAll(async () => {
    await Promise.all(
      [
        sampleMp4,
        narrowMp4,
        long14sMp4,
        staticJpg,
        corruptMp4,
        expectedGif,
        narrowGif,
        trimmedGif,
        staticOutGif,
        failedGif,
      ].map((p) => rm(p, { force: true }))
    );
  });

  test("converts MP4 to max-160px palette GIF via ffmpeg and cleans up", async () => {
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

  test("converts static JPG image to tiny max-160px 1-frame GIF", async () => {
    const outPath = await convertImageToGif(staticJpg, staticOutGif);
    expect(outPath).toBe(staticOutGif);
    expect(existsSync(staticOutGif)).toBe(true);

    const bytes = await Bun.file(staticOutGif).bytes();
    const header = new TextDecoder().decode(bytes.subarray(0, 6));
    const width = bytes[6]! | (bytes[7]! << 8);
    expect(header).toBe("GIF89a");
    expect(width).toBe(160);
    expect(bytes.byteLength).toBeLessThan(30 * 1024); // Very compact (<30KB)

    await cleanupFile(staticOutGif);
    expect(existsSync(staticOutGif)).toBe(false);
  });

  test("does not upscale videos narrower than 160px", async () => {
    await convertToGif(narrowMp4, narrowGif);
    const bytes = await Bun.file(narrowGif).bytes();
    const width = bytes[6]! | (bytes[7]! << 8);
    expect(width).toBe(120);
    await cleanupFile(narrowGif);
  });

  test("auto-trims a 14s video to only the first 8 seconds in output GIF", async () => {
    const inputDuration = await getVideoDuration(long14sMp4);
    expect(inputDuration).toBeGreaterThan(13.5);
    expect(isValidDuration(inputDuration)).toBe(true);

    await convertToGif(long14sMp4, trimmedGif);
    const outputDuration = await getVideoDuration(trimmedGif);
    expect(outputDuration).toBeGreaterThanOrEqual(7.8);
    expect(outputDuration).toBeLessThanOrEqual(8.2);
    await cleanupFile(trimmedGif);
  });

  test("throws clean errors on corrupt/missing media and deletes partial output file", async () => {
    await expect(getVideoDuration(corruptMp4)).rejects.toThrow("ffprobe failed");
    await expect(convertToGif(corruptMp4, failedGif)).rejects.toThrow(
      "ffmpeg failed"
    );
    await expect(convertImageToGif(corruptMp4, failedGif)).rejects.toThrow(
      "ffmpeg image convert failed"
    );
    expect(existsSync(failedGif)).toBe(false);
  });
});

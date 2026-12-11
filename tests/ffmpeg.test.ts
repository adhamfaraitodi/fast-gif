import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  cleanupFile,
  convertImageToGif,
  convertToGif,
  createLimiter,
  downloadDirectGif,
  ffmpegStats,
  getVideoDuration,
  isValidGifBytes,
  isValidGifFile,
  resizeGif,
} from "../src/ffmpeg";
import {
  FFMPEG_CONCURRENCY,
  GIF_SIZE_PRESETS,
  MAX_GIF_DIMENSION,
  isValidDuration,
} from "../src/media";

function makeMinimalGif(
  version: "89a" | "87a" | "88a" = "89a",
  width = 1,
  height = 1,
  trailer = 0x3b,
  trailingNulls = 0
): Uint8Array {
  const buf = new Uint8Array(14 + trailingNulls);
  buf.set([
    0x47,
    0x49,
    0x46,
    0x38,
    version.charCodeAt(1),
    version.charCodeAt(2),
    width & 0xff,
    (width >> 8) & 0xff,
    height & 0xff,
    (height >> 8) & 0xff,
    0x00,
    0x00,
    0x00,
    trailer,
  ]);
  return buf;
}

describe("FFmpeg Concurrency Limiter (Railway RAM guard)", () => {
  test("never runs more than N tasks at once, keeps result order, and frees the slot when a task throws", async () => {
    const limit = createLimiter(2);
    let active = 0;
    let peak = 0;
    const task = (value: number, fail = false) =>
      limit(async () => {
        active++;
        peak = Math.max(peak, active);
        await Bun.sleep(15);
        active--;
        if (fail) throw new Error("boom");
        return value;
      });

    const results = await Promise.allSettled([
      task(1),
      task(2, true),
      task(3),
      task(4),
      task(5),
    ]);

    expect(peak).toBe(2);
    expect(
      results.map((r) => (r.status === "fulfilled" ? r.value : "failed"))
    ).toEqual([1, "failed", 3, 4, 5]);
    expect(FFMPEG_CONCURRENCY).toBe(2);
  });
});

describe("Sprint 8: GIF Structure Validation (Header, Dimensions & 0x3B Trailer)", () => {
  test("accepts valid GIF89a/GIF87a (with optional trailing NUL padding) and rejects empty, truncated, bad-version, 0x0, or >8192px payloads", async () => {
    const ok89 = makeMinimalGif("89a", 160, 120);
    const ok87 = makeMinimalGif("87a", 1, 1);
    const okPadded = makeMinimalGif("89a", 320, 240, 0x3b, 3);
    const badVersion = makeMinimalGif("88a", 160, 120);
    const zeroDim = makeMinimalGif("89a", 0, 120);
    const overDim = makeMinimalGif("89a", MAX_GIF_DIMENSION + 1, 120);
    const noTrailer = makeMinimalGif("89a", 160, 120, 0x00);
    const allZeroTail = new Uint8Array(40);
    allZeroTail.set(makeMinimalGif("89a", 160, 120, 0x3b)); // trailer pushed beyond 16-byte tail window

    expect(isValidGifBytes(ok89)).toBe(true);
    expect(isValidGifBytes(ok87)).toBe(true);
    expect(isValidGifBytes(okPadded)).toBe(true);
    expect(isValidGifBytes(new Uint8Array(0))).toBe(false);
    expect(isValidGifBytes(ok89.subarray(0, 13))).toBe(false);
    expect(isValidGifBytes(badVersion)).toBe(false);
    expect(isValidGifBytes(zeroDim)).toBe(false);
    expect(isValidGifBytes(overDim)).toBe(false);
    expect(isValidGifBytes(noTrailer)).toBe(false);
    expect(isValidGifBytes(allZeroTail)).toBe(false);

    const validPath = join(tmpdir(), `fast-gif-s8-valid-${process.pid}.gif`);
    const truncPath = join(tmpdir(), `fast-gif-s8-trunc-${process.pid}.gif`);
    const emptyPath = join(tmpdir(), `fast-gif-s8-empty-${process.pid}.gif`);
    await Promise.all([
      writeFile(validPath, okPadded),
      writeFile(truncPath, noTrailer),
      writeFile(emptyPath, new Uint8Array(0)),
    ]);
    try {
      expect(await isValidGifFile(validPath)).toBe(true);
      expect(await isValidGifFile(truncPath)).toBe(false);
      expect(await isValidGifFile(emptyPath)).toBe(false);
      expect(await isValidGifFile(`${validPath}.missing`)).toBe(false);
    } finally {
      await Promise.all([
        cleanupFile(validPath),
        cleanupFile(truncPath),
        cleanupFile(emptyPath),
      ]);
    }
  });
});

describe("Direct GIF Download & Size Check", () => {
  test("accepts valid GIF89a & GIF87a, aborts oversized payloads, and rejects tiny, non-GIF, truncated, or structurally invalid GIFs", async () => {
    const gif89a = makeMinimalGif("89a", 1, 1);
    const gif87a = makeMinimalGif("87a", 1, 1);
    const badVersion = makeMinimalGif("88a", 1, 1);
    const zeroDim = makeMinimalGif("89a", 0, 10);
    const truncatedGif = makeMinimalGif("89a", 160, 120, 0x2c); // missing 0x3B trailer
    const bigGifBytes = new Uint8Array(2048);
    bigGifBytes.set(gif89a);
    bigGifBytes[bigGifBytes.length - 1] = 0x3b;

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
        if (pathname === "/bad-version.gif") {
          return new Response(badVersion, { headers: { "Content-Type": "image/gif" } });
        }
        if (pathname === "/zero-dim.gif") {
          return new Response(zeroDim, { headers: { "Content-Type": "image/gif" } });
        }
        if (pathname === "/truncated-trailer.gif") {
          return new Response(truncatedGif, { headers: { "Content-Type": "image/gif" } });
        }
        return new Response("Not found", { status: 404 });
      },
    });

    // Raw TCP server declaring Content-Length: 500 but terminating after 14 bytes
    const tcpServer = createServer((socket) => {
      socket.once("data", () => {
        const head =
          "HTTP/1.1 200 OK\r\n" +
          "Content-Type: image/gif\r\n" +
          "Content-Length: 500\r\n" +
          "Connection: close\r\n\r\n";
        socket.write(head);
        socket.end(gif89a);
      });
    });
    const tcpPort = await new Promise<number>((resolve) => {
      tcpServer.listen(0, "127.0.0.1", () => {
        const addr = tcpServer.address();
        resolve(typeof addr === "object" && addr ? addr.port : 0);
      });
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
      expect(await downloadDirectGif(`${base}/bad-version.gif`, 1024)).toEqual({
        status: "unavailable",
      });
      expect(await downloadDirectGif(`${base}/zero-dim.gif`, 1024)).toEqual({
        status: "unavailable",
      });
      expect(await downloadDirectGif(`${base}/truncated-trailer.gif`, 1024)).toEqual({
        status: "unavailable",
      });
      expect(
        await downloadDirectGif(`http://127.0.0.1:${tcpPort}/length-mismatch.gif`, 1024)
      ).toEqual({
        status: "unavailable",
      });
      expect(await downloadDirectGif(`${base}/missing.gif`, 1024)).toEqual({
        status: "unavailable",
      });
    } finally {
      server.stop(true);
      tcpServer.close();
    }
  });
});

describe("FFmpeg Execution (8s Auto-Trim, Static 1-Frame GIF, Size Presets, -square & Errors)", () => {
  const sampleMp4 = join(tmpdir(), `fast-gif-fixture-${process.pid}.mp4`);
  const narrowMp4 = join(tmpdir(), `fast-gif-narrow-${process.pid}.mp4`);
  const long14sMp4 = join(tmpdir(), `fast-gif-14s-${process.pid}.mp4`);
  const staticJpg = join(tmpdir(), `fast-gif-static-${process.pid}.jpg`);
  const largeGif = join(tmpdir(), `fast-gif-large-in-${process.pid}.gif`);
  const corruptMp4 = join(tmpdir(), `fast-gif-corrupt-${process.pid}.mp4`);
  const expectedGif = join(tmpdir(), `fast-gif-output-${process.pid}.gif`);
  const narrowGif = join(tmpdir(), `fast-gif-narrow-out-${process.pid}.gif`);
  const trimmedGif = join(tmpdir(), `fast-gif-trimmed-out-${process.pid}.gif`);
  const staticOutGif = join(tmpdir(), `fast-gif-static-out-${process.pid}.gif`);
  const resizedOutGif = join(tmpdir(), `fast-gif-resized-out-${process.pid}.gif`);
  const failedGif = join(tmpdir(), `fast-gif-failed-out-${process.pid}.gif`);
  const animWebp = join(tmpdir(), `fast-gif-anim-in-${process.pid}.webp`);
  const webpOutGif = join(tmpdir(), `fast-gif-webp-out-${process.pid}.gif`);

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
    const genAnimGif = async () => {
      const proc = Bun.spawn([
        "ffmpeg",
        "-y",
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "testsrc=duration=1.2:size=400x300:rate=10",
        largeGif,
      ]);
      if ((await proc.exited) !== 0) {
        throw new Error("Failed to generate fixture GIF");
      }
    };
    const genAnimWebp = async () => {
      const proc = Bun.spawn([
        "ffmpeg",
        "-y",
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "testsrc=duration=1:size=320x240:rate=10",
        "-loop",
        "0",
        animWebp,
      ]);
      if ((await proc.exited) !== 0) {
        throw new Error("Failed to generate fixture animated WebP");
      }
    };
    await Promise.all([
      genAnimWebp(),
      genVideo("512x288", 1.5, sampleMp4),
      genVideo("120x90", 1.5, narrowMp4),
      genVideo("320x180", 14, long14sMp4),
      genImage(),
      genAnimGif(),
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
        largeGif,
        corruptMp4,
        expectedGif,
        narrowGif,
        trimmedGif,
        staticOutGif,
        resizedOutGif,
        failedGif,
        animWebp,
        webpOutGif,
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
    expect(await isValidGifFile(expectedGif)).toBe(true);

    const bytes = await Bun.file(expectedGif).bytes();
    const header = new TextDecoder().decode(bytes.subarray(0, 6));
    const width = bytes[6]! | (bytes[7]! << 8);
    expect(header).toBe("GIF89a");
    expect(width).toBe(160);

    await cleanupFile(expectedGif);
    expect(existsSync(expectedGif)).toBe(false);
  });

  test("Sprint 6: exports video, image, and animated GIF at -m (256px), -l (320px), and -full (original) without upscaling", async () => {
    const readWidth = async (filePath: string) => {
      const bytes = await Bun.file(filePath).bytes();
      expect(new TextDecoder().decode(bytes.subarray(0, 6))).toBe("GIF89a");
      return bytes[6]! | (bytes[7]! << 8);
    };

    const vidM = await convertToGif(sampleMp4, undefined, GIF_SIZE_PRESETS.m);
    const vidL = await convertToGif(sampleMp4, undefined, GIF_SIZE_PRESETS.l);
    const vidFull = await convertToGif(sampleMp4, undefined, GIF_SIZE_PRESETS.full);
    const vidNarrowL = await convertToGif(narrowMp4, undefined, GIF_SIZE_PRESETS.l);

    const imgM = await convertImageToGif(staticJpg, undefined, GIF_SIZE_PRESETS.m);
    const imgL = await convertImageToGif(staticJpg, undefined, GIF_SIZE_PRESETS.l);
    const imgFull = await convertImageToGif(staticJpg, undefined, GIF_SIZE_PRESETS.full);

    const gifM = await resizeGif(largeGif, undefined, GIF_SIZE_PRESETS.m);
    const gifL = await resizeGif(largeGif, undefined, GIF_SIZE_PRESETS.l);
    const gifFull = await resizeGif(largeGif, undefined, GIF_SIZE_PRESETS.full);

    try {
      expect(await readWidth(vidM)).toBe(256);
      expect(await readWidth(vidL)).toBe(320);
      expect(await readWidth(vidFull)).toBe(512);
      expect(await readWidth(vidNarrowL)).toBe(120);

      expect(await readWidth(imgM)).toBe(256);
      expect(await readWidth(imgL)).toBe(320);
      expect(await readWidth(imgFull)).toBe(800);

      expect(await readWidth(gifM)).toBe(256);
      expect(await readWidth(gifL)).toBe(320);
      expect(await readWidth(gifFull)).toBe(400);
    } finally {
      await Promise.all(
        [vidM, vidL, vidFull, vidNarrowL, imgM, imgL, imgFull, gifM, gifL, gifFull].map(
          cleanupFile
        )
      );
    }
  });

  test("Sprint 7: squeezes images, videos, and animated GIFs into 1:1 square dimensions (-s 160x160, -m 256x256, -l 320x320, -full min(iw,ih))", async () => {
    const readDimensions = async (filePath: string) => {
      const bytes = await Bun.file(filePath).bytes();
      expect(new TextDecoder().decode(bytes.subarray(0, 6))).toBe("GIF89a");
      return {
        width: bytes[6]! | (bytes[7]! << 8),
        height: bytes[8]! | (bytes[9]! << 8),
      };
    };

    const imgS = await convertImageToGif(staticJpg, undefined, GIF_SIZE_PRESETS.s, true);
    const imgM = await convertImageToGif(staticJpg, undefined, GIF_SIZE_PRESETS.m, true);
    const imgL = await convertImageToGif(staticJpg, undefined, GIF_SIZE_PRESETS.l, true);
    const imgFull = await convertImageToGif(
      staticJpg,
      undefined,
      GIF_SIZE_PRESETS.full,
      true
    );
    const vidS = await convertToGif(sampleMp4, undefined, GIF_SIZE_PRESETS.s, true);
    const vidNarrowS = await convertToGif(narrowMp4, undefined, GIF_SIZE_PRESETS.s, true);
    const gifS = await resizeGif(largeGif, undefined, GIF_SIZE_PRESETS.s, true);

    try {
      expect(await readDimensions(imgS)).toEqual({ width: 160, height: 160 });
      expect(await readDimensions(imgM)).toEqual({ width: 256, height: 256 });
      expect(await readDimensions(imgL)).toEqual({ width: 320, height: 320 });
      expect(await readDimensions(imgFull)).toEqual({ width: 600, height: 600 });
      expect(await readDimensions(vidS)).toEqual({ width: 160, height: 160 });
      expect(await readDimensions(vidNarrowS)).toEqual({ width: 160, height: 160 });
      expect(await readDimensions(gifS)).toEqual({ width: 160, height: 160 });
    } finally {
      await Promise.all(
        [imgS, imgM, imgL, imgFull, vidS, vidNarrowS, gifS].map(cleanupFile)
      );
    }
  });

  test("sends Discordbot User-Agent on HTTP inputs so crawler-gated streams (e.g. hhinstagram) probe and convert cleanly", async () => {
    const uaServer = Bun.serve({
      port: 0,
      fetch(req) {
        const ua = req.headers.get("user-agent") ?? "";
        if (!ua.includes("Discordbot")) {
          return new Response("<!DOCTYPE html><html>blocked</html>", {
            headers: { "Content-Type": "text/html" },
          });
        }
        return new Response(Bun.file(sampleMp4), {
          headers: { "Content-Type": "video/mp4" },
        });
      },
    });

    try {
      const httpUrl = `http://127.0.0.1:${uaServer.port}/reel/TEST`;
      const dur = await getVideoDuration(httpUrl);
      expect(dur).toBeGreaterThan(1.2);

      const outGif = await convertToGif(httpUrl);
      expect(existsSync(outGif)).toBe(true);
      await cleanupFile(outGif);
    } finally {
      uaServer.stop(true);
    }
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
    expect(bytes.byteLength).toBeLessThan(30 * 1024);

    await cleanupFile(staticOutGif);
    expect(existsSync(staticOutGif)).toBe(false);
  });

  test("downscales 400x300 animated GIF to max-160px animated GIF via resizeGif", async () => {
    const inSize = Bun.file(largeGif).size;
    const outPath = await resizeGif(largeGif, resizedOutGif);
    expect(outPath).toBe(resizedOutGif);
    expect(existsSync(resizedOutGif)).toBe(true);

    const bytes = await Bun.file(resizedOutGif).bytes();
    const header = new TextDecoder().decode(bytes.subarray(0, 6));
    const width = bytes[6]! | (bytes[7]! << 8);
    const height = bytes[8]! | (bytes[9]! << 8);
    expect(header).toBe("GIF89a");
    expect(width).toBe(160);
    expect(height).toBe(120);
    expect(bytes.byteLength).toBeLessThan(inSize);

    await cleanupFile(resizedOutGif);
    expect(existsSync(resizedOutGif)).toBe(false);
  });

  test("converts animated WebP to animated max-160px GIF via resizeGif", async () => {
    await resizeGif(animWebp, webpOutGif);
    const bytes = await Bun.file(webpOutGif).bytes();
    expect(new TextDecoder().decode(bytes.subarray(0, 6))).toBe("GIF89a");
    expect(bytes[6]! | (bytes[7]! << 8)).toBe(160);

    const probe = Bun.spawn(
      [
        "ffprobe",
        "-v",
        "error",
        "-count_frames",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=nb_read_frames",
        "-of",
        "csv=p=0",
        webpOutGif,
      ],
      { stdout: "pipe" }
    );
    const frames = Number((await new Response(probe.stdout).text()).trim());
    expect(frames).toBeGreaterThan(1);
    await cleanupFile(webpOutGif);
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

  test("caps concurrent ffprobe getVideoDuration bursts via global ffmpegSlot (<= 2)", async () => {
    ffmpegStats.peakActive = 0;
    const durations = await Promise.all([
      getVideoDuration(sampleMp4),
      getVideoDuration(sampleMp4),
      getVideoDuration(sampleMp4),
      getVideoDuration(sampleMp4),
    ]);
    expect(durations).toHaveLength(4);
    expect(ffmpegStats.peakActive).toBe(2);
  });

  test("throws clean errors on corrupt/missing media and deletes partial output file", async () => {
    await expect(getVideoDuration(corruptMp4)).rejects.toThrow("ffprobe failed");
    await expect(convertToGif(corruptMp4, failedGif)).rejects.toThrow(
      "ffmpeg failed"
    );
    await expect(convertImageToGif(corruptMp4, failedGif)).rejects.toThrow(
      "ffmpeg image convert failed"
    );
    await expect(resizeGif(corruptMp4, failedGif)).rejects.toThrow(
      "ffmpeg gif resize failed"
    );
    expect(existsSync(failedGif)).toBe(false);
  });
});

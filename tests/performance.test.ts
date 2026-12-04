import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { processMessage } from "../src/bot";
import {
  cleanupFile,
  convertToGif,
  downloadDirectGif,
  extractTwitterUrls,
  fetchTwitterMedia,
  getVideoDuration,
} from "../src/pipeline";

describe("Performance Benchmarks", () => {
  const sample15sMp4 = join(tmpdir(), `fast-gif-perf-15s-${process.pid}.mp4`);
  const sample1MbGif = new Uint8Array(1024 * 1024);
  sample1MbGif.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]); // GIF89a

  let server: ReturnType<typeof Bun.serve>;
  let apiUrl = "";

  beforeAll(async () => {
    const proc = Bun.spawn([
      "ffmpeg",
      "-y",
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc=duration=15:size=1280x720:rate=30",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-pix_fmt",
      "yuv420p",
      sample15sMp4,
    ]);
    if ((await proc.exited) !== 0) {
      throw new Error("Failed to generate 15s HD benchmark MP4");
    }

    server = Bun.serve({
      port: 0,
      fetch(req) {
        const url = new URL(req.url);
        if (url.pathname === "/i/status/999") {
          return Response.json({
            code: 200,
            tweet: {
              media: {
                videos: [
                  {
                    type: "video",
                    url: `http://127.0.0.1:${server.port}/video.mp4?v=1`,
                    duration: 15.0,
                  },
                ],
              },
            },
          });
        }
        if (url.pathname === "/i/status/400") {
          return Response.json({
            code: 200,
            tweet: {
              media: {
                videos: [1, 2, 3, 4].map((n) => ({
                  type: "video",
                  url: `http://127.0.0.1:${server.port}/video.mp4?v=${n}`,
                  duration: 15.0,
                })),
              },
            },
          });
        }
        if (url.pathname === "/video.mp4") {
          return new Response(Bun.file(sample15sMp4), {
            headers: { "Content-Type": "video/mp4" },
          });
        }
        if (url.pathname === "/direct-1mb.gif") {
          return new Response(sample1MbGif, {
            headers: { "Content-Type": "image/gif" },
          });
        }
        if (url.pathname === "/direct-15mb.gif") {
          const stream = new ReadableStream<Uint8Array>({
            pull(controller) {
              controller.enqueue(sample1MbGif);
            },
          });
          return new Response(stream, {
            headers: {
              "Content-Type": "image/gif",
              "Content-Length": String(15 * 1024 * 1024),
            },
          });
        }
        return new Response("Not found", { status: 404 });
      },
    });
    apiUrl = `http://127.0.0.1:${server.port}`;
  });

  afterAll(async () => {
    server?.stop(true);
    await rm(sample15sMp4, { force: true });
  });

  test("hot-path message filtering handles 10,000 messages under 200ms", async () => {
    const iterations = 10_000;

    const t0 = performance.now();
    for (let i = 0; i < iterations; i++) {
      extractTwitterUrls("hey everyone how is your day going? check https://youtube.com/watch?v=123");
    }
    const nonMatchMs = performance.now() - t0;

    const t1 = performance.now();
    for (let i = 0; i < iterations; i++) {
      extractTwitterUrls(
        "compare ||https://x.com/user/status/1234567890123456789?s=20|| and <https://twitter.com/u/status/987654321>!"
      );
    }
    const multiMatchMs = performance.now() - t1;

    const t2 = performance.now();
    for (let i = 0; i < iterations; i++) {
      await processMessage({
        author: { bot: false },
        content: "regular chat message with no twitter links",
        reply: async () => {},
      });
    }
    const ignoredMsgMs = performance.now() - t2;

    console.table({
      "Regex non-match (10k msgs)": {
        "Total (ms)": Number(nonMatchMs.toFixed(2)),
        "Per msg (us)": Number(((nonMatchMs * 1000) / iterations).toFixed(3)),
      },
      "Regex multi+spoiler match (10k msgs)": {
        "Total (ms)": Number(multiMatchMs.toFixed(2)),
        "Per msg (us)": Number(((multiMatchMs * 1000) / iterations).toFixed(3)),
      },
      "processMessage ignore (10k msgs)": {
        "Total (ms)": Number(ignoredMsgMs.toFixed(2)),
        "Per msg (us)": Number(((ignoredMsgMs * 1000) / iterations).toFixed(3)),
      },
    });

    expect(nonMatchMs).toBeLessThan(200);
    expect(multiMatchMs).toBeLessThan(200);
    expect(ignoredMsgMs).toBeLessThan(200);
  });

  test("direct GIF pass-through (1MB download & 15MB early-abort) completes in < 200ms with zero FFmpeg", async () => {
    const tOk = performance.now();
    const okRes = await downloadDirectGif(`${apiUrl}/direct-1mb.gif`);
    const okMs = performance.now() - tOk;
    expect(okRes.status).toBe("ok");
    if (okRes.status === "ok") {
      await cleanupFile(okRes.path);
    }

    const tReject = performance.now();
    const rejectRes = await downloadDirectGif(`${apiUrl}/direct-15mb.gif`);
    const rejectMs = performance.now() - tReject;
    expect(rejectRes).toEqual({ status: "too_large" });

    console.table({
      "Direct 1MB GIF pass-through": { Value: `${okMs.toFixed(2)} ms`, Budget: "< 200 ms" },
      "Direct 15MB GIF stream abort": { Value: `${rejectMs.toFixed(2)} ms`, Budget: "< 200 ms" },
    });

    expect(okMs).toBeLessThan(200);
    expect(rejectMs).toBeLessThan(200);
  });

  test("15s 720p@30fps auto-trim -> 7s 160px palette GIF + 4x parallel multi-asset burst meet latency & RAM budgets", async () => {
    Bun.gc(true);
    const memBefore = process.memoryUsage();

    const tExtract = performance.now();
    const mediaList = await fetchTwitterMedia("https://x.com/u/status/999", {
      fxBaseUrl: apiUrl,
      vxBaseUrl: apiUrl,
    });
    const extractMs = performance.now() - tExtract;
    expect(mediaList).toHaveLength(1);
    expect(mediaList[0]?.duration).toBe(15.0);

    const tProbe = performance.now();
    const probedDuration = await getVideoDuration(mediaList[0]!.url);
    const probeMs = performance.now() - tProbe;
    expect(probedDuration).toBeCloseTo(15, 0);

    const tConvert = performance.now();
    const gifPath = await convertToGif(mediaList[0]!.url);
    const convertMs = performance.now() - tConvert;

    const gifSizeBytes = Bun.file(gifPath).size;
    await cleanupFile(gifPath);
    expect(existsSync(gifPath)).toBe(false);

    const multiMedia = await fetchTwitterMedia("https://x.com/u/status/400", {
      fxBaseUrl: apiUrl,
      vxBaseUrl: apiUrl,
    });
    expect(multiMedia).toHaveLength(4);

    const tParallel = performance.now();
    const parallelPaths = await Promise.all(
      multiMedia.map((m) => convertToGif(m.url))
    );
    const parallel4xMs = performance.now() - tParallel;
    const memPeak = process.memoryUsage();

    await Promise.all(parallelPaths.map(cleanupFile));

    Bun.gc(true);
    const memAfter = process.memoryUsage();

    const fastPathMs = extractMs + convertMs;
    const rssMb = memPeak.rss / (1024 * 1024);
    const heapUsedMb = memPeak.heapUsed / (1024 * 1024);
    const heapDeltaMb = (memAfter.heapUsed - memBefore.heapUsed) / (1024 * 1024);
    const gifSizeKb = gifSizeBytes / 1024;

    console.table({
      "FxTwitter extract + duration (HTTP)": { Value: `${extractMs.toFixed(2)} ms`, Budget: "< 500 ms" },
      "ffprobe fallback (15s 720p HTTP)": { Value: `${probeMs.toFixed(2)} ms`, Budget: "< 3000 ms" },
      "Single 15s->7s auto-trim 160px GIF": { Value: `${convertMs.toFixed(2)} ms`, Budget: "< 8000 ms" },
      "4x Parallel 15s->7s 720p burst": { Value: `${parallel4xMs.toFixed(2)} ms`, Budget: "< 15000 ms" },
      "Output GIF size (trimmed 7s)": { Value: `${gifSizeKb.toFixed(1)} KB`, Budget: "< 10240 KB (Discord 10MB)" },
      "Bun Peak RSS (after 4x parallel)": { Value: `${rssMb.toFixed(1)} MB`, Budget: "< 256 MB" },
      "Bun Heap Used": { Value: `${heapUsedMb.toFixed(2)} MB`, Budget: "< 64 MB" },
      "Post-GC Heap Delta": { Value: `${heapDeltaMb.toFixed(2)} MB`, Budget: "< 5 MB" },
    });

    expect(probeMs).toBeLessThan(3000);
    expect(convertMs).toBeLessThan(8000);
    expect(fastPathMs).toBeLessThan(8500);
    expect(parallel4xMs).toBeLessThan(15_000);
    expect(gifSizeBytes).toBeGreaterThan(0);
    expect(gifSizeBytes).toBeLessThan(10 * 1024 * 1024);
    expect(rssMb).toBeLessThan(256);
    expect(heapDeltaMb).toBeLessThan(5);
  });
});

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { processMessage } from "../src/bot";
import {
  cleanupFile,
  convertToGif,
  extractTwitterUrls,
  fetchCobaltMp4Url,
  getVideoDuration,
} from "../src/pipeline";

describe("Performance Benchmarks", () => {
  const sample7sMp4 = join(tmpdir(), `fast-gif-perf-7s-${process.pid}.mp4`);
  let server: ReturnType<typeof Bun.serve>;
  let apiUrl = "";

  beforeAll(async () => {
    // Generate realistic worst-case allowed input: 7.0s, 1280x720 HD, 30 FPS moving pattern
    const proc = Bun.spawn([
      "ffmpeg",
      "-y",
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc=duration=7:size=1280x720:rate=30",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-pix_fmt",
      "yuv420p",
      sample7sMp4,
    ]);
    if ((await proc.exited) !== 0) {
      throw new Error("Failed to generate 7s HD benchmark MP4");
    }

    server = Bun.serve({
      port: 0,
      async fetch(req) {
        const url = new URL(req.url);
        if (req.method === "POST" && url.pathname === "/") {
          return Response.json({
            status: "redirect",
            url: `http://127.0.0.1:${server.port}/video.mp4`,
          });
        }
        if (url.pathname === "/video.mp4") {
          return new Response(Bun.file(sample7sMp4), {
            headers: { "Content-Type": "video/mp4" },
          });
        }
        return new Response("Not found", { status: 404 });
      },
    });
    apiUrl = `http://127.0.0.1:${server.port}/`;
  });

  afterAll(async () => {
    server?.stop(true);
    await rm(sample7sMp4, { force: true });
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
      extractTwitterUrls("omg look at this https://x.com/user/status/1234567890123456789?s=20 lol!");
    }
    const matchMs = performance.now() - t1;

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
      "Regex match (10k msgs)": {
        "Total (ms)": Number(matchMs.toFixed(2)),
        "Per msg (us)": Number(((matchMs * 1000) / iterations).toFixed(3)),
      },
      "processMessage ignore (10k msgs)": {
        "Total (ms)": Number(ignoredMsgMs.toFixed(2)),
        "Per msg (us)": Number(((ignoredMsgMs * 1000) / iterations).toFixed(3)),
      },
    });

    expect(nonMatchMs).toBeLessThan(200);
    expect(matchMs).toBeLessThan(200);
    expect(ignoredMsgMs).toBeLessThan(200);
  });

  test("7s 720p@30fps HTTP stream -> 256px@10fps GIF meets latency, size, and 512MB RAM budgets", async () => {
    Bun.gc(true);
    const memBefore = process.memoryUsage();

    const tCobalt = performance.now();
    const mp4Url = await fetchCobaltMp4Url("https://x.com/u/status/999", apiUrl);
    const cobaltMs = performance.now() - tCobalt;
    expect(mp4Url).not.toBeNull();

    const tProbe = performance.now();
    const duration = await getVideoDuration(mp4Url!);
    const probeMs = performance.now() - tProbe;
    expect(duration).toBeCloseTo(7, 0);

    const tConvert = performance.now();
    const gifPath = await convertToGif(mp4Url!);
    const convertMs = performance.now() - tConvert;

    const gifSizeBytes = Bun.file(gifPath).size;
    const memPeak = process.memoryUsage();

    await cleanupFile(gifPath);
    expect(existsSync(gifPath)).toBe(false);

    Bun.gc(true);
    const memAfter = process.memoryUsage();

    const totalPipelineMs = cobaltMs + probeMs + convertMs;
    const rssMb = memPeak.rss / (1024 * 1024);
    const heapUsedMb = memPeak.heapUsed / (1024 * 1024);
    const heapDeltaMb = (memAfter.heapUsed - memBefore.heapUsed) / (1024 * 1024);
    const gifSizeKb = gifSizeBytes / 1024;

    console.table({
      "Cobalt extract (local HTTP)": { Value: `${cobaltMs.toFixed(2)} ms`, Budget: "< 500 ms" },
      "ffprobe duration (7s 720p HTTP)": { Value: `${probeMs.toFixed(2)} ms`, Budget: "< 3000 ms" },
      "ffmpeg convert (7s 720p -> 256px GIF)": { Value: `${convertMs.toFixed(2)} ms`, Budget: "< 8000 ms" },
      "Total local pipeline": { Value: `${totalPipelineMs.toFixed(2)} ms`, Budget: "< 10000 ms" },
      "Output GIF size": { Value: `${gifSizeKb.toFixed(1)} KB`, Budget: "< 10240 KB (Discord 10MB)" },
      "Bun Peak RSS": { Value: `${rssMb.toFixed(1)} MB`, Budget: "< 256 MB (Render Free 512MB)" },
      "Bun Heap Used": { Value: `${heapUsedMb.toFixed(2)} MB`, Budget: "< 64 MB" },
      "Post-GC Heap Delta": { Value: `${heapDeltaMb.toFixed(2)} MB`, Budget: "< 5 MB" },
    });

    expect(probeMs).toBeLessThan(3000);
    expect(convertMs).toBeLessThan(8000);
    expect(totalPipelineMs).toBeLessThan(10_000);
    expect(gifSizeBytes).toBeGreaterThan(0);
    expect(gifSizeBytes).toBeLessThan(10 * 1024 * 1024); // Discord 10MB attachment limit
    expect(rssMb).toBeLessThan(256); // Well under Render Free Tier 512MB RAM limit
    expect(heapDeltaMb).toBeLessThan(5); // No JS memory leak
  });
});

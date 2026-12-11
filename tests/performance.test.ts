import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ReplyFile, processMessage } from "../src/bot";
import {
  GIF_SIZE_PRESETS,
  MAX_VIDEO_GIF_BYTES,
  cleanupFile,
  convertImageToGif,
  convertToGif,
  downloadDirectGif,
  extractSupportedUrls,
  ffmpegStats,
  fetchTwitterMedia,
  getVideoDuration,
  parseGifCommand,
  resizeGif,
} from "../src/pipeline";

describe("Performance Benchmarks (Sprint 6)", () => {
  const sample20sMp4 = join(tmpdir(), `fast-gif-perf-20s-${process.pid}.mp4`);
  const sampleStaticJpg = join(tmpdir(), `fast-gif-perf-img-${process.pid}.jpg`);
  const sampleAnimGif = join(tmpdir(), `fast-gif-perf-anim-${process.pid}.gif`);
  const sample1MbGif = new Uint8Array(1024 * 1024);
  sample1MbGif.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00]); // GIF89a 1x1
  sample1MbGif[sample1MbGif.length - 1] = 0x3b; // GIF trailer
  const sample150KbGif = new Uint8Array(150 * 1024);
  sample150KbGif.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00]); // GIF89a 1x1
  sample150KbGif[sample150KbGif.length - 1] = 0x3b; // GIF trailer

  let server: ReturnType<typeof Bun.serve>;
  let apiUrl = "";

  beforeAll(async () => {
    const genVid = Bun.spawn([
      "ffmpeg",
      "-y",
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc=duration=20:size=1280x720:rate=30",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-pix_fmt",
      "yuv420p",
      sample20sMp4,
    ]);
    const genImg = Bun.spawn([
      "ffmpeg",
      "-y",
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc=duration=0.1:size=1200x1200:rate=1",
      "-frames:v",
      "1",
      sampleStaticJpg,
    ]);
    const genAnim = Bun.spawn([
      "ffmpeg",
      "-y",
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc=duration=0.6:size=320x320:rate=10",
      sampleAnimGif,
    ]);
    const [vidCode, imgCode, animCode] = await Promise.all([
      genVid.exited,
      genImg.exited,
      genAnim.exited,
    ]);
    if (vidCode !== 0 || imgCode !== 0 || animCode !== 0) {
      throw new Error("Failed to generate Sprint 6 benchmark fixtures");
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
                    duration: 20.0,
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
                  duration: 20.0,
                })),
              },
            },
          });
        }
        if (url.pathname === "/video.mp4") {
          return new Response(Bun.file(sample20sMp4), {
            headers: { "Content-Type": "video/mp4" },
          });
        }
        if (url.pathname === "/photo.jpg") {
          return new Response(Bun.file(sampleStaticJpg), {
            headers: { "Content-Type": "image/jpeg" },
          });
        }
        if (url.pathname === "/anim-320.gif") {
          return new Response(Bun.file(sampleAnimGif), {
            headers: { "Content-Type": "image/gif" },
          });
        }
        if (url.pathname === "/direct-1mb.gif") {
          return new Response(sample1MbGif, {
            headers: { "Content-Type": "image/gif" },
          });
        }
        if (url.pathname === "/bot-150kb.gif") {
          return new Response(sample150KbGif, {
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
    await Promise.all([
      rm(sample20sMp4, { force: true }),
      rm(sampleStaticJpg, { force: true }),
      rm(sampleAnimGif, { force: true }),
    ]);
  });

  test("hot-path URL, embed-fixer & @bot name/size-flag parsing handles 10,000 messages under 200ms", async () => {
    const iterations = 10_000;

    const t0 = performance.now();
    for (let i = 0; i < iterations; i++) {
      extractSupportedUrls(
        "hey https://twitter.com/u/status/1 https://tenor.com/view/cat-1 https://klipy.com/gifs/dog https://youtube.com/watch?v=123"
      );
    }
    const nonMatchMs = performance.now() - t0;

    const t1 = performance.now();
    for (let i = 0; i < iterations; i++) {
      extractSupportedUrls(
        "||https://x.com/u/status/1|| https://cunnyx.com/u/status/2 <https://fixupx.com/u/status/3> https://fixvx.com/u/status/4 https://vt.tiktok.com/ZSY1/ https://www.instagram.com/reel/DRIwnlcko1Y/ https://www.facebook.com/share/r/1JiMudVVyX/!"
      );
    }
    const multiPlatformMs = performance.now() - t1;

    const t2 = performance.now();
    for (let i = 0; i < iterations; i++) {
      parseGifCommand('<@777> "kucing joget" -l https://cunnyx.com/u/status/1');
    }
    const commandParseMs = performance.now() - t2;

    const t3 = performance.now();
    for (let i = 0; i < iterations; i++) {
      await processMessage({
        author: { bot: false },
        content: "regular chat message with no supported links",
        reply: async () => {},
      });
    }
    const ignoredMsgMs = performance.now() - t3;

    console.table({
      "Regex non-match (10k msgs)": {
        "Total (ms)": Number(nonMatchMs.toFixed(2)),
        "Per msg (us)": Number(((nonMatchMs * 1000) / iterations).toFixed(3)),
      },
      "Multi-platform URL match (10k msgs)": {
        "Total (ms)": Number(multiPlatformMs.toFixed(2)),
        "Per msg (us)": Number(((multiPlatformMs * 1000) / iterations).toFixed(3)),
      },
      "Custom GIF @bot name + size flag parse (10k msgs)": {
        "Total (ms)": Number(commandParseMs.toFixed(2)),
        "Per msg (us)": Number(((commandParseMs * 1000) / iterations).toFixed(3)),
      },
      "processMessage ignore (10k msgs)": {
        "Total (ms)": Number(ignoredMsgMs.toFixed(2)),
        "Per msg (us)": Number(((ignoredMsgMs * 1000) / iterations).toFixed(3)),
      },
    });

    expect(nonMatchMs).toBeLessThan(200);
    expect(multiPlatformMs).toBeLessThan(200);
    expect(commandParseMs).toBeLessThan(200);
    expect(ignoredMsgMs).toBeLessThan(200);
  });

  test("static JPG, 160px GIF downscale, direct GIF pass-through & post-GIF @bot stream rename meet speed & size budgets", async () => {
    const tImg = performance.now();
    const imgGifPath = await convertImageToGif(`${apiUrl}/photo.jpg`);
    const imgMs = performance.now();
    const imgElapsedMs = imgMs - tImg;
    const imgGifKb = Bun.file(imgGifPath).size / 1024;
    await cleanupFile(imgGifPath);

    const tResize = performance.now();
    const resizedGifPath = await resizeGif(`${apiUrl}/anim-320.gif`);
    const resizeMs = performance.now() - tResize;
    const resizedGifKb = Bun.file(resizedGifPath).size / 1024;
    await cleanupFile(resizedGifPath);

    const tOk = performance.now();
    const okRes = await downloadDirectGif(`${apiUrl}/direct-1mb.gif`);
    const okMs = performance.now() - tOk;
    expect(okRes.status).toBe("ok");
    if (okRes.status === "ok") await cleanupFile(okRes.path);

    const tReject = performance.now();
    const rejectRes = await downloadDirectGif(`${apiUrl}/direct-15mb.gif`);
    const rejectMs = performance.now() - tReject;
    expect(rejectRes).toEqual({ status: "too_large" });

    // Post-GIF bot reply stream rename (zero FFmpeg execution)
    const renamedPayloads: ReplyFile[][] = [];
    const tRename = performance.now();
    await processMessage({
      author: { bot: false },
      content: "<@777> kucing_joget",
      client: { user: { id: "777" } },
      attachments: [],
      reference: { messageId: "bot-gif-msg" },
      fetchReference: async () => ({
        author: { id: "777" },
        attachments: [
          {
            url: `${apiUrl}/bot-150kb.gif`,
            contentType: "image/gif",
            size: sample150KbGif.byteLength,
          },
        ],
      }),
      reply: async (opts) => {
        renamedPayloads.push(opts.files);
      },
    });
    const streamRenameMs = performance.now() - tRename;
    expect(renamedPayloads).toHaveLength(1);
    expect(renamedPayloads[0]?.[0]).toMatchObject({ name: "kucing_joget.gif" });

    console.table({
      "Static 1200px JPG -> 160px 1-frame GIF": {
        Value: `${imgElapsedMs.toFixed(2)} ms (${imgGifKb.toFixed(1)} KB)`,
        Budget: "< 1500 ms (< 50 KB)",
      },
      "Uploaded 320px GIF -> 160px downscale": {
        Value: `${resizeMs.toFixed(2)} ms (${resizedGifKb.toFixed(1)} KB)`,
        Budget: "< 1500 ms (< 100 KB)",
      },
      "Direct 1MB GIF pass-through": { Value: `${okMs.toFixed(2)} ms`, Budget: "< 200 ms" },
      "Direct 15MB GIF stream abort": { Value: `${rejectMs.toFixed(2)} ms`, Budget: "< 200 ms" },
      "Post-GIF reply @bot stream rename (150KB)": {
        Value: `${streamRenameMs.toFixed(2)} ms`,
        Budget: "< 200 ms",
      },
    });

    expect(imgElapsedMs).toBeLessThan(1500);
    expect(imgGifKb).toBeLessThan(50);
    expect(resizeMs).toBeLessThan(1500);
    expect(resizedGifKb).toBeLessThan(100);
    expect(okMs).toBeLessThan(200);
    expect(rejectMs).toBeLessThan(200);
    expect(streamRenameMs).toBeLessThan(200);
  });

  test("20s 720p@30fps auto-trim -> 8s 160px & 320px (-l) palette GIF + 4x parallel multi-asset burst meet latency & RAM budgets", async () => {
    Bun.gc(true);
    const memBefore = process.memoryUsage();

    const tExtract = performance.now();
    const mediaList = await fetchTwitterMedia("https://cunnyx.com/u/status/999", {
      fxBaseUrl: apiUrl,
      vxBaseUrl: apiUrl,
    });
    const extractMs = performance.now() - tExtract;
    expect(mediaList).toHaveLength(1);
    expect(mediaList[0]?.duration).toBe(20.0);

    const tProbe = performance.now();
    const probedDuration = await getVideoDuration(mediaList[0]!.url);
    const probeMs = performance.now() - tProbe;
    expect(probedDuration).toBeCloseTo(20, 0);

    const tConvert = performance.now();
    const gifPath = await convertToGif(mediaList[0]!.url);
    const convertMs = performance.now() - tConvert;

    const gifSizeBytes = Bun.file(gifPath).size;
    await cleanupFile(gifPath);
    expect(existsSync(gifPath)).toBe(false);

    const tConvertL = performance.now();
    const gifPathL = await convertToGif(mediaList[0]!.url, undefined, GIF_SIZE_PRESETS.l);
    const convertLMs = performance.now() - tConvertL;
    const gifLSizeBytes = Bun.file(gifPathL).size;
    await cleanupFile(gifPathL);
    expect(existsSync(gifPathL)).toBe(false);

    const multiMedia = await fetchTwitterMedia("https://x.com/u/status/400", {
      fxBaseUrl: apiUrl,
      vxBaseUrl: apiUrl,
    });
    expect(multiMedia).toHaveLength(4);

    ffmpegStats.peakActive = 0;
    ffmpegStats.peakRssBytes = 0;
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
    const gifLSizeKb = gifLSizeBytes / 1024;
    const ffmpegRssMb = ffmpegStats.peakRssBytes / (1024 * 1024);
    const worstCaseTotalMb = rssMb + ffmpegRssMb * ffmpegStats.peakActive;

    console.table({
      "FxTwitter/Embed-Fixer extract + duration": { Value: `${extractMs.toFixed(2)} ms`, Budget: "< 500 ms" },
      "ffprobe fallback (20s 720p HTTP)": { Value: `${probeMs.toFixed(2)} ms`, Budget: "< 3000 ms" },
      "Single 20s->8s auto-trim 160px (-s) GIF": { Value: `${convertMs.toFixed(2)} ms (${gifSizeKb.toFixed(1)} KB)`, Budget: "< 8000 ms (< 6 MB)" },
      "Single 20s->8s auto-trim 320px (-l) GIF": { Value: `${convertLMs.toFixed(2)} ms (${gifLSizeKb.toFixed(1)} KB)`, Budget: "< 8000 ms (< 6 MB)" },
      "4x Parallel 20s->8s 720p burst": { Value: `${parallel4xMs.toFixed(2)} ms`, Budget: "< 15000 ms" },
      "Bun Peak RSS (after 4x parallel)": { Value: `${rssMb.toFixed(1)} MB`, Budget: "< 256 MB" },
      "FFmpeg peak RSS per process": { Value: `${ffmpegRssMb.toFixed(1)} MB`, Budget: "< 130 MB" },
      "FFmpeg peak concurrent processes": { Value: String(ffmpegStats.peakActive), Budget: "<= 2" },
      "Worst-case total RAM (Bun + FFmpeg)": { Value: `${worstCaseTotalMb.toFixed(1)} MB`, Budget: "< 340 MB" },
      "Bun Heap Used": { Value: `${heapUsedMb.toFixed(2)} MB`, Budget: "< 64 MB" },
      "Post-GC Heap Delta": { Value: `${heapDeltaMb.toFixed(2)} MB`, Budget: "< 5 MB" },
    });

    expect(probeMs).toBeLessThan(3000);
    expect(convertMs).toBeLessThan(8000);
    expect(convertLMs).toBeLessThan(8000);
    expect(fastPathMs).toBeLessThan(8500);
    expect(parallel4xMs).toBeLessThan(15_000);
    expect(gifSizeBytes).toBeGreaterThan(0);
    expect(gifSizeBytes).toBeLessThan(MAX_VIDEO_GIF_BYTES);
    expect(gifLSizeBytes).toBeGreaterThan(0);
    expect(gifLSizeBytes).toBeLessThan(MAX_VIDEO_GIF_BYTES);
    expect(rssMb).toBeLessThan(256);
    expect(heapDeltaMb).toBeLessThan(5);
    expect(ffmpegStats.peakActive).toBe(2);
    expect(ffmpegRssMb).toBeGreaterThan(5); // sanity: catches KB-vs-bytes unit mix-ups
    // Static Linux mwader/static-ffmpeg maps ~60 MB read-only ELF code pages into ru_maxrss (~97-101 MB total)
    expect(ffmpegRssMb).toBeLessThan(130);
    expect(worstCaseTotalMb).toBeLessThan(340);
  });
});

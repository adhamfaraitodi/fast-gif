import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Events, GatewayIntentBits } from "discord.js";
import { createDiscordClient, processMessage } from "../src/bot";

describe("Discord Client Setup", () => {
  test("configures required Gateway intents and registers Ready + MessageCreate listeners", () => {
    const client = createDiscordClient();
    expect(client.options.intents.has(GatewayIntentBits.Guilds)).toBe(true);
    expect(client.options.intents.has(GatewayIntentBits.GuildMessages)).toBe(true);
    expect(client.options.intents.has(GatewayIntentBits.MessageContent)).toBe(true);
    expect(client.listenerCount(Events.ClientReady)).toBe(1);
    expect(client.listenerCount(Events.MessageCreate)).toBe(1);
    client.destroy();
  });
});

describe("Bot Message Handler (Twitter/X & TikTok + Static Image + 25s)", () => {
  test("ignores bot messages, Tenor, Klipy, and messages without supported URLs immediately", async () => {
    let fetchCalls = 0;
    const fakeDeps = {
      fetchMediaFromUrl: async () => {
        fetchCalls++;
        return [];
      },
    };

    await processMessage(
      { author: { bot: true }, content: "https://x.com/u/status/1", reply: async () => {} },
      fakeDeps
    );
    await processMessage(
      {
        author: { bot: false },
        content:
          "https://tenor.com/view/goku-123 https://klipy.com/gifs/begone-witch https://youtube.com",
        reply: async () => {},
      },
      fakeDeps
    );

    expect(fetchCalls).toBe(0);
  });

  test("accepts videos <= 25s without ffprobe when metadata has duration, rejects > 25s, and cleans up temp file", async () => {
    const tempGif1 = join(tmpdir(), `fast-gif-bot-1-${process.pid}.gif`);
    const tempGif2 = join(tmpdir(), `fast-gif-bot-2-${process.pid}.gif`);
    await writeFile(tempGif1, "GIF89a");
    await writeFile(tempGif2, "GIF89a");

    const uploadedFiles: string[][] = [];
    let probeCalls = 0;

    // 23.8s video (<= 25s) on TikTok -> accepted without ffprobe & auto-trimmed to 8s!
    await processMessage(
      {
        author: { bot: false },
        content: "watch https://vt.tiktok.com/ZSY123/",
        reply: async (opts) => {
          uploadedFiles.push(opts.files);
        },
      },
      {
        fetchMediaFromUrl: async () => [
          {
            url: "https://v16m.tiktokcdn.com/100.mp4",
            duration: 23.8,
            isGif: false,
            isImage: false,
          },
        ],
        getVideoDuration: async () => {
          probeCalls++;
          return 23.8;
        },
        convertToGif: async () => tempGif1,
      }
    );

    expect(probeCalls).toBe(0);
    expect(uploadedFiles).toEqual([[tempGif1]]);
    expect(existsSync(tempGif1)).toBe(false);

    // > 25s (28.0s) -> rejected immediately!
    let convertCalls = 0;
    let replyCalls = 0;
    await processMessage(
      {
        author: { bot: false },
        content: "too long https://x.com/u/status/150",
        reply: async () => {
          replyCalls++;
        },
      },
      {
        fetchMediaFromUrl: async () => [
          {
            url: "https://video.twimg.com/150.mp4",
            duration: 28.0,
            isGif: false,
            isImage: false,
          },
        ],
        getVideoDuration: async () => {
          probeCalls++;
          return 28.0;
        },
        convertToGif: async () => {
          convertCalls++;
          return tempGif2;
        },
      }
    );
    expect(probeCalls).toBe(0);
    expect(convertCalls).toBe(0);
    expect(replyCalls).toBe(0);

    // Undefined duration + upload failure -> probes via ffprobe & cleans up temp file
    await processMessage(
      {
        author: { bot: false },
        content: "watch https://x.com/u/status/200",
        reply: async () => {
          throw new Error("Discord upload failed");
        },
      },
      {
        fetchMediaFromUrl: async () => [
          {
            url: "https://video.twimg.com/200.mp4",
            duration: undefined,
            isGif: false,
            isImage: false,
          },
        ],
        getVideoDuration: async () => {
          probeCalls++;
          return 21.0;
        },
        convertToGif: async () => tempGif2,
      }
    );

    expect(probeCalls).toBe(1);
    expect(existsSync(tempGif2)).toBe(false);
  });

  test("converts static Twitter images via convertImageToGif without ffprobe or video convertToGif", async () => {
    const imgGif = join(tmpdir(), `fast-gif-img-${process.pid}.gif`);
    await writeFile(imgGif, "GIF89a_IMG");

    let probeCalls = 0;
    let videoConvertCalls = 0;
    let imageConvertCalls = 0;
    const uploaded: string[][] = [];

    await processMessage(
      {
        author: { bot: false },
        content: "nice pic https://x.com/u/status/777",
        reply: async (opts) => {
          uploaded.push(opts.files);
        },
      },
      {
        fetchMediaFromUrl: async () => [
          {
            url: "https://pbs.twimg.com/media/pic777.jpg",
            isGif: false,
            isImage: true,
          },
        ],
        getVideoDuration: async () => {
          probeCalls++;
          return 0;
        },
        convertToGif: async () => {
          videoConvertCalls++;
          return imgGif;
        },
        convertImageToGif: async () => {
          imageConvertCalls++;
          return imgGif;
        },
      }
    );

    expect(probeCalls).toBe(0);
    expect(videoConvertCalls).toBe(0);
    expect(imageConvertCalls).toBe(1);
    expect(uploaded).toEqual([[imgGif]]);
    expect(existsSync(imgGif)).toBe(false);
  });

  test("downloads Twitter GIFs directly without ffprobe/ffmpeg, skips oversized GIFs, and falls back to MP4 if unavailable", async () => {
    const directGif = join(tmpdir(), `fast-gif-direct-${process.pid}.gif`);
    const fallbackGif = join(tmpdir(), `fast-gif-fallback-${process.pid}.gif`);
    await writeFile(directGif, "GIF89a");
    await writeFile(fallbackGif, "GIF89a");

    const uploaded: string[][] = [];
    let probeCalls = 0;
    let convertCalls = 0;

    // 1. Twitter GIF within 10MB -> direct download only!
    await processMessage(
      {
        author: { bot: false },
        content: "https://x.com/u/status/111",
        reply: async (opts) => {
          uploaded.push(opts.files);
        },
      },
      {
        fetchMediaFromUrl: async () => [
          {
            url: "https://video.twimg.com/tweet_video/A1.mp4",
            isGif: true,
            isImage: false,
            gifUrl: "https://gif.fxtwitter.com/tweet_video/A1.gif",
          },
        ],
        downloadDirectGif: async () => ({ status: "ok", path: directGif }),
        getVideoDuration: async () => {
          probeCalls++;
          return 3;
        },
        convertToGif: async () => {
          convertCalls++;
          return fallbackGif;
        },
      }
    );

    expect(probeCalls).toBe(0);
    expect(convertCalls).toBe(0);
    expect(uploaded).toEqual([[directGif]]);
    expect(existsSync(directGif)).toBe(false);

    // 2. Oversized Twitter GIF (>10MB) -> skipped without processing!
    await processMessage(
      {
        author: { bot: false },
        content: "https://x.com/u/status/222",
        reply: async (opts) => {
          uploaded.push(opts.files);
        },
      },
      {
        fetchMediaFromUrl: async () => [
          {
            url: "https://video.twimg.com/tweet_video/Huge.mp4",
            isGif: true,
            isImage: false,
            gifUrl: "https://gif.fxtwitter.com/tweet_video/Huge.gif",
          },
        ],
        downloadDirectGif: async () => ({ status: "too_large" }),
      }
    );

    expect(uploaded).toEqual([[directGif]]);

    // 3. Direct GIF unavailable -> falls back to MP4 stream
    await processMessage(
      {
        author: { bot: false },
        content: "https://x.com/u/status/333",
        reply: async (opts) => {
          uploaded.push(opts.files);
        },
      },
      {
        fetchMediaFromUrl: async () => [
          {
            url: "https://video.twimg.com/tweet_video/Down.mp4",
            isGif: true,
            isImage: false,
            gifUrl: "https://gif.fxtwitter.com/tweet_video/Down.gif",
          },
        ],
        downloadDirectGif: async () => ({ status: "unavailable" }),
        getVideoDuration: async () => {
          probeCalls++;
          return 4.5;
        },
        convertToGif: async () => {
          convertCalls++;
          return fallbackGif;
        },
      }
    );

    expect(probeCalls).toBe(1);
    expect(convertCalls).toBe(1);
    expect(uploaded).toEqual([[directGif], [fallbackGif]]);
    expect(existsSync(fallbackGif)).toBe(false);
  });

  test("processes mixed video + GIF + static image assets concurrently, isolates errors, and splits >10-file batches", async () => {
    const gifVideo = join(tmpdir(), `fast-gif-mix-v-${process.pid}.gif`);
    const gifAnim = join(tmpdir(), `fast-gif-mix-g-${process.pid}.gif`);
    const gifPhoto = join(tmpdir(), `fast-gif-mix-p-${process.pid}.gif`);
    await writeFile(gifVideo, "GIF89a_V");
    await writeFile(gifAnim, "GIF89a_G");
    await writeFile(gifPhoto, "GIF89a_P");

    let activeCount = 0;
    let maxConcurrent = 0;
    const uploadedBatches: string[][] = [];

    await processMessage(
      {
        author: { bot: false },
        content: "mixed post https://x.com/u/status/444",
        reply: async (opts) => {
          uploadedBatches.push(opts.files);
        },
      },
      {
        fetchMediaFromUrl: async () => [
          { url: "https://video.twimg.com/1.mp4", duration: 24, isGif: false, isImage: false },
          { url: "https://video.twimg.com/too-long.mp4", duration: 30, isGif: false, isImage: false },
          { url: "https://pbs.twimg.com/broken.jpg", isGif: false, isImage: true },
          {
            url: "https://video.twimg.com/tweet_video/2.mp4",
            isGif: true,
            isImage: false,
            gifUrl: "https://gif.fxtwitter.com/tweet_video/2.gif",
          },
          { url: "https://pbs.twimg.com/media/3.jpg", isGif: false, isImage: true },
        ],
        convertToGif: async () => {
          activeCount++;
          maxConcurrent = Math.max(maxConcurrent, activeCount);
          await Bun.sleep(40);
          activeCount--;
          return gifVideo;
        },
        downloadDirectGif: async () => {
          activeCount++;
          maxConcurrent = Math.max(maxConcurrent, activeCount);
          await Bun.sleep(40);
          activeCount--;
          return { status: "ok", path: gifAnim };
        },
        convertImageToGif: async (url) => {
          if (url.includes("broken")) {
            throw new Error("corrupt image");
          }
          activeCount++;
          maxConcurrent = Math.max(maxConcurrent, activeCount);
          await Bun.sleep(40);
          activeCount--;
          return gifPhoto;
        },
      }
    );

    expect(maxConcurrent).toBe(3);
    expect(uploadedBatches).toEqual([[gifVideo, gifAnim, gifPhoto]]);
    expect(existsSync(gifVideo)).toBe(false);
    expect(existsSync(gifAnim)).toBe(false);
    expect(existsSync(gifPhoto)).toBe(false);

    // 11 TikTok photo slides -> split into [10 files] + [1 file] Discord replies
    const slideFiles = await Promise.all(
      Array.from({ length: 11 }, async (_, i) => {
        const p = join(tmpdir(), `fast-gif-slide-${i}-${process.pid}.gif`);
        await writeFile(p, "GIF89a");
        return p;
      })
    );
    const slideBatches: string[][] = [];

    await processMessage(
      {
        author: { bot: false },
        content: "https://www.tiktok.com/@u/photo/11slides",
        reply: async (opts) => {
          slideBatches.push(opts.files);
        },
      },
      {
        fetchMediaFromUrl: async () =>
          slideFiles.map((_, i) => ({
            url: `https://p16.tiktokcdn.com/s${i}.jpg`,
            isGif: false,
            isImage: true,
          })),
        convertImageToGif: async (url) => {
          const idx = Number(url.match(/s(\d+)\.jpg/)?.[1] ?? 0);
          return slideFiles[idx]!;
        },
      }
    );

    expect(slideBatches).toHaveLength(2);
    expect(slideBatches[0]).toHaveLength(10);
    expect(slideBatches[1]).toHaveLength(1);
    for (const p of slideFiles) {
      expect(existsSync(p)).toBe(false);
    }
  });
});

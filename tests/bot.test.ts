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

describe("Bot Message Handler", () => {
  test("ignores bot messages and messages without Twitter/X URLs immediately", async () => {
    let fetchCalls = 0;
    const fakeDeps = {
      fetchTwitterMedia: async () => {
        fetchCalls++;
        return [];
      },
    };

    await processMessage(
      { author: { bot: true }, content: "https://x.com/u/status/1", reply: async () => {} },
      fakeDeps
    );
    await processMessage(
      { author: { bot: false }, content: "just chatting here", reply: async () => {} },
      fakeDeps
    );

    expect(fetchCalls).toBe(0);
  });

  test("accepts videos <= 20s without ffprobe when metadata has duration, rejects > 20s, and cleans up temp file", async () => {
    const tempGif1 = join(tmpdir(), `fast-gif-bot-1-${process.pid}.gif`);
    const tempGif2 = join(tmpdir(), `fast-gif-bot-2-${process.pid}.gif`);
    await writeFile(tempGif1, "GIF89a");
    await writeFile(tempGif2, "GIF89a");

    const uploadedFiles: string[][] = [];
    let probeCalls = 0;

    await processMessage(
      {
        author: { bot: false },
        content: "watch https://x.com/u/status/100",
        reply: async (opts) => {
          uploadedFiles.push(opts.files);
        },
      },
      {
        fetchTwitterMedia: async () => [
          {
            url: "https://video.twimg.com/100.mp4",
            duration: 16.4,
            isGif: false,
          },
        ],
        getVideoDuration: async () => {
          probeCalls++;
          return 16.4;
        },
        convertToGif: async () => tempGif1,
      }
    );

    expect(probeCalls).toBe(0);
    expect(uploadedFiles).toEqual([[tempGif1]]);
    expect(existsSync(tempGif1)).toBe(false);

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
        fetchTwitterMedia: async () => [
          {
            url: "https://video.twimg.com/150.mp4",
            duration: 25.0,
            isGif: false,
          },
        ],
        getVideoDuration: async () => {
          probeCalls++;
          return 25.0;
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

    await processMessage(
      {
        author: { bot: false },
        content: "watch https://x.com/u/status/200",
        reply: async () => {
          throw new Error("Discord upload failed");
        },
      },
      {
        fetchTwitterMedia: async () => [
          {
            url: "https://video.twimg.com/200.mp4",
            duration: undefined,
            isGif: false,
          },
        ],
        getVideoDuration: async () => {
          probeCalls++;
          return 14.0;
        },
        convertToGif: async () => tempGif2,
      }
    );

    expect(probeCalls).toBe(1);
    expect(existsSync(tempGif2)).toBe(false);
  });

  test("downloads Twitter GIFs directly without ffprobe/ffmpeg, skips oversized GIFs, and falls back if unavailable", async () => {
    const directGif = join(tmpdir(), `fast-gif-direct-${process.pid}.gif`);
    const fallbackGif = join(tmpdir(), `fast-gif-fallback-${process.pid}.gif`);
    await writeFile(directGif, "GIF89a");
    await writeFile(fallbackGif, "GIF89a");

    const uploaded: string[][] = [];
    let probeCalls = 0;
    let convertCalls = 0;

    await processMessage(
      {
        author: { bot: false },
        content: "https://x.com/Princesah009/status/111",
        reply: async (opts) => {
          uploaded.push(opts.files);
        },
      },
      {
        fetchTwitterMedia: async () => [
          {
            url: "https://video.twimg.com/tweet_video/Cat111.mp4",
            duration: undefined,
            isGif: true,
            gifUrl: "https://gif.fxtwitter.com/tweet_video/Cat111.gif",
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

    await processMessage(
      {
        author: { bot: false },
        content: "https://x.com/Princesah009/status/222",
        reply: async (opts) => {
          uploaded.push(opts.files);
        },
      },
      {
        fetchTwitterMedia: async () => [
          {
            url: "https://video.twimg.com/tweet_video/Huge222.mp4",
            duration: undefined,
            isGif: true,
            gifUrl: "https://gif.fxtwitter.com/tweet_video/Huge222.gif",
          },
        ],
        downloadDirectGif: async () => ({ status: "too_large" }),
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

    await processMessage(
      {
        author: { bot: false },
        content: "https://x.com/Princesah009/status/333",
        reply: async (opts) => {
          uploaded.push(opts.files);
        },
      },
      {
        fetchTwitterMedia: async () => [
          {
            url: "https://video.twimg.com/tweet_video/Down333.mp4",
            duration: undefined,
            isGif: true,
            gifUrl: "https://gif.fxtwitter.com/tweet_video/Down333.gif",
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

  test("processes multiple assets concurrently, isolates per-asset failures, preserves order, and cleans up all files", async () => {
    const gifA = join(tmpdir(), `fast-gif-multi-a-${process.pid}.gif`);
    const gifB = join(tmpdir(), `fast-gif-multi-b-${process.pid}.gif`);
    const gifC = join(tmpdir(), `fast-gif-multi-c-${process.pid}.gif`);
    await writeFile(gifA, "GIF89a_A");
    await writeFile(gifB, "GIF89a_B");
    await writeFile(gifC, "GIF89a_C");

    let activeCount = 0;
    let maxConcurrent = 0;
    const uploadedBatches: string[][] = [];

    await processMessage(
      {
        author: { bot: false },
        content: "multi post https://x.com/u/status/444",
        reply: async (opts) => {
          uploadedBatches.push(opts.files);
        },
      },
      {
        fetchTwitterMedia: async () => [
          { url: "https://video.twimg.com/1.mp4", duration: 12, isGif: false },
          { url: "https://video.twimg.com/too-long.mp4", duration: 25, isGif: false },
          { url: "https://video.twimg.com/corrupt.mp4", duration: 5, isGif: false },
          {
            url: "https://video.twimg.com/tweet_video/2.mp4",
            isGif: true,
            gifUrl: "https://gif.fxtwitter.com/tweet_video/2.gif",
          },
          { url: "https://video.twimg.com/3.mp4", duration: 18, isGif: false },
        ],
        downloadDirectGif: async () => {
          activeCount++;
          maxConcurrent = Math.max(maxConcurrent, activeCount);
          await Bun.sleep(40);
          activeCount--;
          return { status: "ok", path: gifB };
        },
        convertToGif: async (inputUrl) => {
          activeCount++;
          maxConcurrent = Math.max(maxConcurrent, activeCount);
          await Bun.sleep(40);
          activeCount--;
          if (inputUrl.includes("corrupt")) {
            throw new Error("Simulated ffmpeg crash on single asset");
          }
          return inputUrl.endsWith("1.mp4") ? gifA : gifC;
        },
      }
    );

    expect(maxConcurrent).toBe(4);
    expect(uploadedBatches).toEqual([[gifA, gifB, gifC]]);
    expect(existsSync(gifA)).toBe(false);
    expect(existsSync(gifB)).toBe(false);
    expect(existsSync(gifC)).toBe(false);
  });

  test("handles multiple distinct tweet URLs in a single chat message", async () => {
    const gifTweet1 = join(tmpdir(), `fast-gif-t1-${process.pid}.gif`);
    const gifTweet2 = join(tmpdir(), `fast-gif-t2-${process.pid}.gif`);
    await writeFile(gifTweet1, "GIF89a_1");
    await writeFile(gifTweet2, "GIF89a_2");

    const replies: string[][] = [];
    await processMessage(
      {
        author: { bot: false },
        content:
          "compare ||https://x.com/a/status/10|| and https://twitter.com/b/status/20",
        reply: async (opts) => {
          replies.push(opts.files);
        },
      },
      {
        fetchTwitterMedia: async (tweetUrl) => [
          {
            url: tweetUrl.includes("/10")
              ? "https://video.twimg.com/10.mp4"
              : "https://video.twimg.com/20.mp4",
            duration: 6,
            isGif: false,
          },
        ],
        convertToGif: async (mp4Url) =>
          mp4Url.includes("10.mp4") ? gifTweet1 : gifTweet2,
      }
    );

    expect(replies).toEqual([[gifTweet1], [gifTweet2]]);
    expect(existsSync(gifTweet1)).toBe(false);
    expect(existsSync(gifTweet2)).toBe(false);
  });

  test("splits multi-asset reply batches by 10MB cap or >10 file count, and cleans up even if 2nd batch fails", async () => {
    const gif1 = join(tmpdir(), `fast-gif-big1-${process.pid}.gif`);
    const gif2 = join(tmpdir(), `fast-gif-big2-${process.pid}.gif`);
    await writeFile(gif1, new Uint8Array(6 * 1024 * 1024));
    await writeFile(gif2, new Uint8Array(6 * 1024 * 1024));

    const sizeBatches: string[][] = [];
    await processMessage(
      {
        author: { bot: false },
        content: "https://x.com/u/status/555",
        reply: async (opts) => {
          sizeBatches.push(opts.files);
          if (sizeBatches.length === 2) {
            throw new Error("Rate limit on 2nd reply");
          }
        },
      },
      {
        fetchTwitterMedia: async () => [
          {
            url: "https://video.twimg.com/tweet_video/b1.mp4",
            isGif: true,
            gifUrl: "https://gif.fxtwitter.com/tweet_video/b1.gif",
          },
          {
            url: "https://video.twimg.com/tweet_video/b2.mp4",
            isGif: true,
            gifUrl: "https://gif.fxtwitter.com/tweet_video/b2.gif",
          },
        ],
        downloadDirectGif: async (url) => ({
          status: "ok",
          path: url.includes("b1") ? gif1 : gif2,
        }),
      }
    );

    expect(sizeBatches).toEqual([[gif1], [gif2]]);
    expect(existsSync(gif1)).toBe(false);
    expect(existsSync(gif2)).toBe(false);

    const elevenPaths = await Promise.all(
      Array.from({ length: 11 }, async (_, i) => {
        const p = join(tmpdir(), `fast-gif-cnt-${i}-${process.pid}.gif`);
        await writeFile(p, "GIF89a");
        return p;
      })
    );

    const countBatches: string[][] = [];
    await processMessage(
      {
        author: { bot: false },
        content: "https://x.com/u/status/666",
        reply: async (opts) => {
          countBatches.push(opts.files);
        },
      },
      {
        fetchTwitterMedia: async () =>
          elevenPaths.map((_, i) => ({
            url: `https://video.twimg.com/${i}.mp4`,
            duration: 3,
            isGif: false,
          })),
        convertToGif: async (url) => {
          const idx = Number(url.match(/\/(\d+)\.mp4$/)?.[1] ?? 0);
          return elevenPaths[idx]!;
        },
      }
    );

    expect(countBatches).toHaveLength(2);
    expect(countBatches[0]).toHaveLength(10);
    expect(countBatches[1]).toHaveLength(1);
    for (const p of elevenPaths) {
      expect(existsSync(p)).toBe(false);
    }
  });
});

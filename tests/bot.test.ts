import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { processMessage } from "../src/bot";

describe("Bot Message Handler", () => {
  test("ignores bot messages and messages without Twitter/X URLs immediately", async () => {
    let fetchCalls = 0;
    const fakeDeps = {
      fetchTwitterMedia: async () => {
        fetchCalls++;
        return null;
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

  test("skips ffprobe when API metadata provides duration, falls back to ffprobe when omitted, and cleans up temp file", async () => {
    const tempGif1 = join(tmpdir(), `fast-gif-bot-1-${process.pid}.gif`);
    const tempGif2 = join(tmpdir(), `fast-gif-bot-2-${process.pid}.gif`);
    await writeFile(tempGif1, "GIF89a");
    await writeFile(tempGif2, "GIF89a");

    const uploadedFiles: string[][] = [];
    let probeCalls = 0;

    // 1. Metadata duration provided (5.2s) -> skips ffprobe completely!
    await processMessage(
      {
        author: { bot: false },
        content: "watch https://x.com/u/status/100",
        reply: async (opts) => {
          uploadedFiles.push(opts.files);
        },
      },
      {
        fetchTwitterMedia: async () => ({
          url: "https://video.twimg.com/100.mp4",
          duration: 5.2,
          isGif: false,
        }),
        getVideoDuration: async () => {
          probeCalls++;
          return 5.2;
        },
        convertToGif: async () => tempGif1,
      }
    );

    expect(probeCalls).toBe(0);
    expect(uploadedFiles).toEqual([[tempGif1]]);
    expect(existsSync(tempGif1)).toBe(false);

    // 2. Metadata duration > 7s (12.5s) -> rejected immediately without ffprobe or convert!
    let convertCalls = 0;
    await processMessage(
      {
        author: { bot: false },
        content: "too long https://x.com/u/status/150",
        reply: async () => {},
      },
      {
        fetchTwitterMedia: async () => ({
          url: "https://video.twimg.com/150.mp4",
          duration: 12.5,
          isGif: false,
        }),
        getVideoDuration: async () => {
          probeCalls++;
          return 12.5;
        },
        convertToGif: async () => {
          convertCalls++;
          return tempGif2;
        },
      }
    );
    expect(probeCalls).toBe(0);
    expect(convertCalls).toBe(0);

    // 3. Metadata duration undefined + upload failure -> probes via ffprobe & still cleans up temp file
    await processMessage(
      {
        author: { bot: false },
        content: "watch https://x.com/u/status/200",
        reply: async () => {
          throw new Error("Discord upload failed");
        },
      },
      {
        fetchTwitterMedia: async () => ({
          url: "https://video.twimg.com/200.mp4",
          duration: undefined,
          isGif: false,
        }),
        getVideoDuration: async () => {
          probeCalls++;
          return 4.0;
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

    // 1. Direct GIF within size limit -> zero ffprobe, zero ffmpeg!
    await processMessage(
      {
        author: { bot: false },
        content: "https://x.com/Princesah009/status/111",
        reply: async (opts) => {
          uploaded.push(opts.files);
        },
      },
      {
        fetchTwitterMedia: async () => ({
          url: "https://video.twimg.com/tweet_video/Cat111.mp4",
          duration: undefined,
          isGif: true,
          gifUrl: "https://gif.fxtwitter.com/tweet_video/Cat111.gif",
        }),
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

    // 2. Direct GIF exceeds size limit -> skip without processing
    await processMessage(
      {
        author: { bot: false },
        content: "https://x.com/Princesah009/status/222",
        reply: async (opts) => {
          uploaded.push(opts.files);
        },
      },
      {
        fetchTwitterMedia: async () => ({
          url: "https://video.twimg.com/tweet_video/Huge222.mp4",
          duration: undefined,
          isGif: true,
          gifUrl: "https://gif.fxtwitter.com/tweet_video/Huge222.gif",
        }),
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

    // 3. Direct GIF upstream unavailable -> fallback to ffmpeg pipeline
    await processMessage(
      {
        author: { bot: false },
        content: "https://x.com/Princesah009/status/333",
        reply: async (opts) => {
          uploaded.push(opts.files);
        },
      },
      {
        fetchTwitterMedia: async () => ({
          url: "https://video.twimg.com/tweet_video/Down333.mp4",
          duration: undefined,
          isGif: true,
          gifUrl: "https://gif.fxtwitter.com/tweet_video/Down333.gif",
        }),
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
});

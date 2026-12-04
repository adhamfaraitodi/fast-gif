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

    // 3. Metadata duration undefined (e.g. VxTwitter GIF) + upload failure -> probes via ffprobe & still cleans up temp file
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
});

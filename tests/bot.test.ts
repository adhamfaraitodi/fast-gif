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
      fetchCobaltMp4Url: async () => {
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

  test("converts <= 7s video, uploads GIF, and deletes temp file even on upload failure", async () => {
    const tempGif1 = join(tmpdir(), `fast-gif-bot-1-${process.pid}.gif`);
    const tempGif2 = join(tmpdir(), `fast-gif-bot-2-${process.pid}.gif`);
    await writeFile(tempGif1, "GIF89a");
    await writeFile(tempGif2, "GIF89a");

    const uploadedFiles: string[][] = [];

    await processMessage(
      {
        author: { bot: false },
        content: "watch https://x.com/u/status/100",
        reply: async (opts) => {
          uploadedFiles.push(opts.files);
        },
      },
      {
        fetchCobaltMp4Url: async () => "https://video.twimg.com/100.mp4",
        getVideoDuration: async () => 5.2,
        convertToGif: async () => tempGif1,
      }
    );

    expect(uploadedFiles).toEqual([[tempGif1]]);
    expect(existsSync(tempGif1)).toBe(false);

    // Even when Discord upload throws, temp file must still be cleaned up
    await processMessage(
      {
        author: { bot: false },
        content: "watch https://x.com/u/status/200",
        reply: async () => {
          throw new Error("Discord upload failed");
        },
      },
      {
        fetchCobaltMp4Url: async () => "https://video.twimg.com/200.mp4",
        getVideoDuration: async () => 4.0,
        convertToGif: async () => tempGif2,
      }
    );

    expect(existsSync(tempGif2)).toBe(false);
  });
});

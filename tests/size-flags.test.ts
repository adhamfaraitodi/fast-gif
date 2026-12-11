import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ReplyFile, processMessage } from "../src/bot";
import {
  type GifMaxWidth,
  MAX_GIF_BYTES,
  MAX_VIDEO_GIF_BYTES,
} from "../src/media";

describe("Sprint 6 & 7: @bot Export Size Flags (-s, -m, -l, -full), -square & 6 MB Video Hardening", () => {
  test("applies -s/-m/-l/-full on @bot / role mention uploads, links, and replies (with or without custom name), while ignoring flags on passive links", async () => {
    const outFiles = await Promise.all(
      Array.from({ length: 7 }, async (_, i) => {
        const p = join(tmpdir(), `fast-gif-s6-${i}-${process.pid}.gif`);
        await writeFile(p, `GIF89a_${i}`);
        return p;
      })
    );

    const replies: ReplyFile[][] = [];
    const seenWidths: Array<{ fn: string; maxWidth: GifMaxWidth | undefined }> = [];
    const reply = async (opts: { files: ReplyFile[] }) => {
      replies.push(opts.files);
    };

    // 1. Managed role mention: "@Fast GIF kucing imut -l" + image upload -> 320px, kucing_imut.gif
    await processMessage(
      {
        author: { bot: false },
        content: "<@&999001> kucing imut -l",
        client: { user: { id: "777" } },
        mentions: { roles: [{ tags: { botId: "777" } }] },
        attachments: [
          {
            url: "https://cdn.discordapp.com/attachments/1/cat.png",
            contentType: "image/png",
            size: 120 * 1024,
          },
        ],
        reply,
      },
      {
        convertImageToGif: async (_url, _out, maxWidth) => {
          seenWidths.push({ fn: "image", maxWidth });
          return outFiles[0]!;
        },
      }
    );

    // 2. Reply "@bot -m" to a user's post (image + >160px GIF) -> 256px, default unnamed
    await processMessage(
      {
        author: { bot: false },
        content: "<@777> -m",
        client: { user: { id: "777" } },
        reference: { messageId: "user-post-1" },
        fetchReference: async () => ({
          author: { id: "888" },
          attachments: [
            {
              url: "https://cdn.discordapp.com/attachments/1/pic.jpg",
              contentType: "image/jpeg",
              size: 100 * 1024,
            },
            {
              url: "https://cdn.discordapp.com/attachments/1/anim.gif",
              contentType: "image/gif",
              size: 500 * 1024,
            },
          ],
        }),
        reply,
      },
      {
        convertImageToGif: async (_url, _out, maxWidth) => {
          seenWidths.push({ fn: "image", maxWidth });
          return outFiles[1]!;
        },
        resizeGif: async (_url, _out, maxWidth) => {
          seenWidths.push({ fn: "resize", maxWidth });
          return outFiles[2]!;
        },
      }
    );

    // 3. Reply "@bot kucing imut -full" to a user's X link message -> original size (null), kucing_imut.gif
    await processMessage(
      {
        author: { bot: false },
        content: "<@777> kucing imut -full",
        client: { user: { id: "777" } },
        reference: { messageId: "user-link-1" },
        fetchReference: async () => ({
          author: { id: "888" },
          content: "cek video https://x.com/u/status/601",
        }),
        reply,
      },
      {
        fetchMediaFromUrl: async () => [
          {
            url: "https://video.twimg.com/601.mp4",
            duration: 5.0,
            isGif: false,
            isImage: false,
          },
        ],
        convertToGif: async (_url, _out, maxWidth) => {
          seenWidths.push({ fn: "video", maxWidth });
          return outFiles[3]!;
        },
      }
    );

    // 4. Direct "@bot -s" with link -> explicit 160px, unnamed
    await processMessage(
      {
        author: { bot: false },
        content: "<@777> -s https://x.com/u/status/602",
        client: { user: { id: "777" } },
        reply,
      },
      {
        fetchMediaFromUrl: async () => [
          {
            url: "https://video.twimg.com/602.mp4",
            duration: 4.0,
            isGif: false,
            isImage: false,
          },
        ],
        convertToGif: async (_url, _out, maxWidth) => {
          seenWidths.push({ fn: "video", maxWidth });
          return outFiles[4]!;
        },
      }
    );

    // 5. Passive link WITHOUT @bot containing "-l" and "-full" -> flags IGNORED, default 160px & unnamed
    await processMessage(
      {
        author: { bot: false },
        content: "kucing -l -full https://x.com/u/status/603",
        client: { user: { id: "777" } },
        reply,
      },
      {
        fetchMediaFromUrl: async () => [
          {
            url: "https://video.twimg.com/603.mp4",
            duration: 6.0,
            isGif: false,
            isImage: false,
          },
        ],
        convertToGif: async (_url, _out, maxWidth) => {
          seenWidths.push({ fn: "video", maxWidth });
          return outFiles[5]!;
        },
      }
    );

    // 6. Reply "@bot -l" (no name) to bot's own GIF -> ignored; "@bot baru -l" -> zero-FFmpeg rename
    let directCalls = 0;
    await processMessage(
      {
        author: { bot: false },
        content: "<@777> -l",
        client: { user: { id: "777" } },
        reference: { messageId: "bot-gif-1" },
        fetchReference: async () => ({
          author: { id: "777" },
          attachments: [
            {
              url: "https://cdn.discordapp.com/attachments/1/bot.gif",
              contentType: "image/gif",
              size: 64 * 1024,
            },
          ],
        }),
        reply,
      },
      {
        downloadDirectGif: async () => {
          directCalls++;
          return { status: "ok", path: outFiles[6]! };
        },
      }
    );
    expect(directCalls).toBe(0);

    await processMessage(
      {
        author: { bot: false },
        content: "<@777> baru -l",
        client: { user: { id: "777" } },
        reference: { messageId: "bot-gif-1" },
        fetchReference: async () => ({
          author: { id: "777" },
          attachments: [
            {
              url: "https://cdn.discordapp.com/attachments/1/bot.gif",
              contentType: "image/gif",
              size: 64 * 1024,
            },
          ],
        }),
        reply,
      },
      {
        downloadDirectGif: async () => {
          directCalls++;
          return { status: "ok", path: outFiles[6]! };
        },
      }
    );
    expect(directCalls).toBe(1);

    expect(seenWidths).toEqual([
      { fn: "image", maxWidth: 320 },
      { fn: "image", maxWidth: 256 },
      { fn: "resize", maxWidth: 256 },
      { fn: "video", maxWidth: null },
      { fn: "video", maxWidth: 160 },
      { fn: "video", maxWidth: 160 },
    ]);
    expect(replies).toEqual([
      [{ attachment: outFiles[0]!, name: "kucing_imut.gif" }],
      [outFiles[1]!, outFiles[2]!],
      [{ attachment: outFiles[3]!, name: "kucing_imut.gif" }],
      [outFiles[4]!],
      [outFiles[5]!],
      [{ attachment: outFiles[6]!, name: "baru.gif" }],
    ]);
    for (const p of outFiles) {
      expect(existsSync(p)).toBe(false);
    }
  });

  test("bypasses X GIF direct pass-through when @bot passes explicit -s/-m/-l, while keeping direct pass-through for -full and default", async () => {
    const directOut = join(tmpdir(), `fast-gif-s6-xgif-dir-${process.pid}.gif`);
    const resizedOut = join(tmpdir(), `fast-gif-s6-xgif-res-${process.pid}.gif`);
    await writeFile(directOut, "GIF89a_DIR");
    await writeFile(resizedOut, "GIF89a_RES");

    let directCalls = 0;
    const videoWidths: Array<GifMaxWidth | undefined> = [];
    const replies: ReplyFile[][] = [];
    const xGifMedia = [
      {
        url: "https://video.twimg.com/tweet_video/X1.mp4",
        gifUrl: "https://gif.fxtwitter.com/tweet_video/X1.gif",
        isGif: true,
        isImage: false,
      },
    ];

    const deps = {
      fetchMediaFromUrl: async () => xGifMedia,
      downloadDirectGif: async () => {
        directCalls++;
        return { status: "ok" as const, path: directOut };
      },
      getVideoDuration: async () => 3.5,
      convertToGif: async (_url: string, _out?: string, maxWidth?: GifMaxWidth) => {
        videoWidths.push(maxWidth);
        return resizedOut;
      },
    };

    // 1. @bot -full -> keeps zero-FFmpeg direct GIF pass-through
    await processMessage(
      {
        author: { bot: false },
        content: "<@777> -full https://x.com/u/status/701",
        client: { user: { id: "777" } },
        reply: async (opts) => {
          replies.push(opts.files);
        },
      },
      deps
    );
    expect(directCalls).toBe(1);
    expect(videoWidths).toEqual([]);

    // 2. @bot -m -> bypasses direct pass-through and converts MP4 at 256px
    await processMessage(
      {
        author: { bot: false },
        content: "<@777> -m https://x.com/u/status/702",
        client: { user: { id: "777" } },
        reply: async (opts) => {
          replies.push(opts.files);
        },
      },
      deps
    );
    expect(directCalls).toBe(1);
    expect(videoWidths).toEqual([256]);
    expect(replies).toEqual([[directOut], [resizedOut]]);
    expect(existsSync(directOut)).toBe(false);
    expect(existsSync(resizedOut)).toBe(false);
  });

  test("silently skips & cleans up 0-byte outputs, video GIFs > 6 MB, and non-video GIFs > 10 MB while sending files within limits", async () => {
    const emptyOut = join(tmpdir(), `fast-gif-s8-empty-${process.pid}.gif`);
    const over6MbVideo = join(tmpdir(), `fast-gif-s6-vid-over-${process.pid}.gif`);
    const exact6MbVideo = join(tmpdir(), `fast-gif-s6-vid-ok-${process.pid}.gif`);
    const ok7MbImage = join(tmpdir(), `fast-gif-s6-img-7mb-${process.pid}.gif`);
    const over10MbImage = join(tmpdir(), `fast-gif-s6-img-over-${process.pid}.gif`);

    await Promise.all([
      writeFile(emptyOut, new Uint8Array(0)),
      writeFile(over6MbVideo, new Uint8Array(MAX_VIDEO_GIF_BYTES + 1)),
      writeFile(exact6MbVideo, new Uint8Array(MAX_VIDEO_GIF_BYTES)),
      writeFile(ok7MbImage, new Uint8Array(7 * 1024 * 1024)),
      writeFile(over10MbImage, new Uint8Array(MAX_GIF_BYTES + 1)),
    ]);

    const replies: ReplyFile[][] = [];
    const reply = async (opts: { files: ReplyFile[] }) => {
      replies.push(opts.files);
    };

    // 0. Sprint 8: 0-byte output -> skipped silently and temp file cleaned up
    await processMessage(
      {
        author: { bot: false },
        content: "<@777>",
        client: { user: { id: "777" } },
        attachments: [
          {
            url: "https://cdn.discordapp.com/attachments/1/empty.png",
            contentType: "image/png",
            size: 1024,
          },
        ],
        reply,
      },
      {
        convertImageToGif: async () => emptyOut,
      }
    );
    expect(replies).toHaveLength(0);
    expect(existsSync(emptyOut)).toBe(false);

    // 1. Video output > 6 MB -> skipped silently and temp file cleaned up
    await processMessage(
      {
        author: { bot: false },
        content: "<@777> -full https://x.com/u/status/801",
        client: { user: { id: "777" } },
        reply,
      },
      {
        fetchMediaFromUrl: async () => [
          {
            url: "https://video.twimg.com/801.mp4",
            duration: 8,
            isGif: false,
            isImage: false,
          },
        ],
        convertToGif: async () => over6MbVideo,
      }
    );
    expect(replies).toHaveLength(0);
    expect(existsSync(over6MbVideo)).toBe(false);

    // 2. Video output === 6 MB -> accepted and sent
    await processMessage(
      {
        author: { bot: false },
        content: "<@777> -full https://x.com/u/status/802",
        client: { user: { id: "777" } },
        reply,
      },
      {
        fetchMediaFromUrl: async () => [
          {
            url: "https://video.twimg.com/802.mp4",
            duration: 8,
            isGif: false,
            isImage: false,
          },
        ],
        convertToGif: async () => exact6MbVideo,
      }
    );
    expect(replies).toEqual([[exact6MbVideo]]);
    expect(existsSync(exact6MbVideo)).toBe(false);

    // 3. Static image output 7 MB (> 6 MB video cap, <= 10 MB Discord cap) -> accepted and sent
    await processMessage(
      {
        author: { bot: false },
        content: "<@777> -full",
        client: { user: { id: "777" } },
        attachments: [
          {
            url: "https://cdn.discordapp.com/attachments/1/big.png",
            contentType: "image/png",
            size: 3 * 1024 * 1024,
          },
        ],
        reply,
      },
      {
        convertImageToGif: async () => ok7MbImage,
      }
    );
    expect(replies).toEqual([[exact6MbVideo], [ok7MbImage]]);
    expect(existsSync(ok7MbImage)).toBe(false);

    // 4. Static image output > 10 MB -> skipped silently and temp file cleaned up
    await processMessage(
      {
        author: { bot: false },
        content: "<@777> -full",
        client: { user: { id: "777" } },
        attachments: [
          {
            url: "https://cdn.discordapp.com/attachments/1/huge.png",
            contentType: "image/png",
            size: 3 * 1024 * 1024,
          },
        ],
        reply,
      },
      {
        convertImageToGif: async () => over10MbImage,
      }
    );
    expect(replies).toEqual([[exact6MbVideo], [ok7MbImage]]);
    expect(existsSync(over10MbImage)).toBe(false);
  });

  test("Sprint 7: forwards -square across @bot uploads, links, X GIFs, Favorited <=160px GIFs & bot GIF replies while ignoring -square on passive links", async () => {
    const outFiles = await Promise.all(
      Array.from({ length: 7 }, async (_, i) => {
        const p = join(tmpdir(), `fast-gif-s7-${i}-${process.pid}.gif`);
        await writeFile(p, `GIF89a_SQ_${i}`);
        return p;
      })
    );

    const seenCalls: Array<{
      fn: string;
      maxWidth: GifMaxWidth | undefined;
      square: boolean | undefined;
    }> = [];
    let directCalls = 0;
    const replies: ReplyFile[][] = [];
    const reply = async (opts: { files: ReplyFile[] }) => {
      replies.push(opts.files);
    };

    // 1. "@Fast GIF kucing -s -square" on image upload -> 160x160 square, kucing.gif
    await processMessage(
      {
        author: { bot: false },
        content: "<@&999001> kucing -s -square",
        client: { user: { id: "777" } },
        mentions: { roles: [{ tags: { botId: "777" } }] },
        attachments: [
          {
            url: "https://cdn.discordapp.com/attachments/1/wide.png",
            contentType: "image/png",
            size: 120 * 1024,
          },
        ],
        reply,
      },
      {
        convertImageToGif: async (_url, _out, maxWidth, square) => {
          seenCalls.push({ fn: "image", maxWidth, square });
          return outFiles[0]!;
        },
      }
    );

    // 2. Passive link WITHOUT @bot containing "-s -square" -> ignored (160px, square: false)
    await processMessage(
      {
        author: { bot: false },
        content: "lihat -s -square https://x.com/u/status/901",
        client: { user: { id: "777" } },
        reply,
      },
      {
        fetchMediaFromUrl: async () => [
          {
            url: "https://pbs.twimg.com/media/901.jpg",
            isGif: false,
            isImage: true,
          },
        ],
        convertImageToGif: async (_url, _out, maxWidth, square) => {
          seenCalls.push({ fn: "image", maxWidth, square });
          return outFiles[1]!;
        },
      }
    );

    // 3. "@bot -full -square" on X GIF -> bypasses direct pass-through and converts MP4 with maxWidth=null, square=true
    await processMessage(
      {
        author: { bot: false },
        content: "<@777> -full -square https://x.com/u/status/902",
        client: { user: { id: "777" } },
        reply,
      },
      {
        fetchMediaFromUrl: async () => [
          {
            url: "https://video.twimg.com/tweet_video/SQ1.mp4",
            gifUrl: "https://gif.fxtwitter.com/tweet_video/SQ1.gif",
            isGif: true,
            isImage: false,
          },
        ],
        downloadDirectGif: async () => {
          directCalls++;
          return { status: "ok", path: outFiles[6]! };
        },
        getVideoDuration: async () => 2.5,
        convertToGif: async (_url, _out, maxWidth, square) => {
          seenCalls.push({ fn: "video", maxWidth, square });
          return outFiles[2]!;
        },
      }
    );

    // 4. Reply "@bot -m -square" to a Favorited <=160px Discord CDN GIF -> bypasses direct pass-through & runs resizeGif(256, true)
    await processMessage(
      {
        author: { bot: false },
        content: "<@777> -m -square",
        client: { user: { id: "777" } },
        reference: { messageId: "fav-gif-1" },
        fetchReference: async () => ({
          author: { id: "888" },
          embeds: [
            {
              url: "https://cdn.discordapp.com/attachments/1/2/wide160.gif?ex=OLD",
              data: { type: "image" },
              thumbnail: {
                url: "https://cdn.discordapp.com/attachments/1/2/wide160.gif?ex=FRESH",
                width: 160,
                height: 90,
              },
            },
          ],
        }),
        reply,
      },
      {
        downloadDirectGif: async () => {
          directCalls++;
          return { status: "ok", path: outFiles[6]! };
        },
        resizeGif: async (_url, _out, maxWidth, square) => {
          seenCalls.push({ fn: "resize", maxWidth, square });
          return outFiles[3]!;
        },
      }
    );

    // 5. Reply bare "@bot -square" (no custom name) & "@bot kotak -square" to bot's own GIF -> squishes to 160x160 via resizeGif
    const botRef = async () => ({
      author: { id: "777" },
      attachments: [
        {
          url: "https://cdn.discordapp.com/attachments/1/fast-gif-wide.gif",
          contentType: "image/gif",
          size: 60 * 1024,
        },
      ],
    });

    await processMessage(
      {
        author: { bot: false },
        content: "<@777> -square",
        client: { user: { id: "777" } },
        reference: { messageId: "bot-gif-sq-unnamed" },
        fetchReference: botRef,
        reply,
      },
      {
        downloadDirectGif: async () => {
          directCalls++;
          return { status: "ok", path: outFiles[6]! };
        },
        resizeGif: async (_url, _out, maxWidth, square) => {
          seenCalls.push({ fn: "resize", maxWidth, square });
          return outFiles[4]!;
        },
      }
    );

    await processMessage(
      {
        author: { bot: false },
        content: "<@777> kotak -square",
        client: { user: { id: "777" } },
        reference: { messageId: "bot-gif-sq" },
        fetchReference: botRef,
        reply,
      },
      {
        downloadDirectGif: async () => {
          directCalls++;
          return { status: "ok", path: outFiles[6]! };
        },
        resizeGif: async (_url, _out, maxWidth, square) => {
          seenCalls.push({ fn: "resize", maxWidth, square });
          return outFiles[5]!;
        },
      }
    );

    expect(directCalls).toBe(0);
    expect(seenCalls).toEqual([
      { fn: "image", maxWidth: 160, square: true },
      { fn: "image", maxWidth: 160, square: false },
      { fn: "video", maxWidth: null, square: true },
      { fn: "resize", maxWidth: 256, square: true },
      { fn: "resize", maxWidth: 160, square: true },
      { fn: "resize", maxWidth: 160, square: true },
    ]);
    expect(replies).toEqual([
      [{ attachment: outFiles[0]!, name: "kucing.gif" }],
      [outFiles[1]!],
      [outFiles[2]!],
      [outFiles[3]!],
      [outFiles[4]!],
      [{ attachment: outFiles[5]!, name: "kotak.gif" }],
    ]);
    await unlink(outFiles[6]!).catch(() => {});
  });
});

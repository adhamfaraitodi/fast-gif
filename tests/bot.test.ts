import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Events, GatewayIntentBits, MessageManager } from "discord.js";
import {
  type ReplyFile,
  createDiscordClient,
  formatReplyFiles,
  isBotMentioned,
  processMessage,
  registerGracefulShutdown,
} from "../src/bot";

describe("Discord Client Setup", () => {
  test("configures required Gateway intents, zero-cache memory limits, and registers Ready + MessageCreate listeners", () => {
    const client = createDiscordClient();
    expect(client.options.intents.has(GatewayIntentBits.Guilds)).toBe(true);
    expect(client.options.intents.has(GatewayIntentBits.GuildMessages)).toBe(true);
    expect(client.options.intents.has(GatewayIntentBits.MessageContent)).toBe(true);
    expect(client.listenerCount(Events.ClientReady)).toBe(1);
    expect(client.listenerCount(Events.MessageCreate)).toBe(1);

    // Zero-cache Railway RAM guard: non-bot users and channel messages are never retained in heap
    (client.users as unknown as { _add: (d: object, cache: boolean) => unknown })._add(
      { id: "123456789", username: "chat_user", bot: false },
      true
    );
    expect(client.users.cache.size).toBe(0);

    const msgCache = client.options.makeCache?.(
      MessageManager as never,
      MessageManager as never,
      MessageManager as never
    ) as { maxSize?: number } | undefined;
    expect(msgCache?.maxSize).toBe(0);

    client.destroy();
  });

  test("isBotMentioned detects explicit <@id>, <@!id>, and managed bot role <@&roleId> tags without matching unrelated roles", () => {
    expect(isBotMentioned("tolong <@999> gif in", "999")).toBe(true);
    expect(isBotMentioned("<@!999>", "999")).toBe(true);
    expect(isBotMentioned("<@999123>", "999")).toBe(false);
    expect(isBotMentioned("<@&999>", "999")).toBe(false);
    expect(
      isBotMentioned("<@&555> senyum baik", "999", [{ tags: { botId: "999" } }])
    ).toBe(true);
    expect(
      isBotMentioned("<@&555> senyum baik", "999", [{ tags: { botId: "888" } }])
    ).toBe(false);
    expect(isBotMentioned("no mention here", "999")).toBe(false);
    expect(isBotMentioned("<@999>", undefined)).toBe(false);
  });

  test("registerGracefulShutdown destroys Discord client and HTTP server once on SIGTERM/SIGINT", async () => {
    const sigtermBefore = process.listenerCount("SIGTERM");
    const sigintBefore = process.listenerCount("SIGINT");
    let destroyCalls = 0;
    let stopCalls = 0;
    const exitCodes: number[] = [];

    const shutdown = registerGracefulShutdown(
      {
        destroy: async () => {
          destroyCalls++;
          await Bun.sleep(5);
        },
      },
      {
        stop: () => {
          stopCalls++;
        },
      },
      (code) => exitCodes.push(code)
    );

    expect(process.listenerCount("SIGTERM")).toBe(sigtermBefore + 1);
    expect(process.listenerCount("SIGINT")).toBe(sigintBefore + 1);

    await Promise.all([shutdown("SIGTERM"), shutdown("SIGINT")]);

    expect(destroyCalls).toBe(1);
    expect(stopCalls).toBe(1);
    expect(exitCodes).toEqual([0]);
    expect(process.listenerCount("SIGTERM")).toBe(sigtermBefore);
    expect(process.listenerCount("SIGINT")).toBe(sigintBefore);
  });
});

describe("Bot Message Handler (X + Embed Fixers, TikTok, Instagram, Facebook & @bot Uploads)", () => {
  test("ignores bot messages, unmentioned attachments, dropped twitter.com, Tenor, Klipy, and unsupported URLs immediately", async () => {
    let fetchCalls = 0;
    let convertCalls = 0;
    const fakeDeps = {
      fetchMediaFromUrl: async () => {
        fetchCalls++;
        return [];
      },
      convertImageToGif: async () => {
        convertCalls++;
        return "unused.gif";
      },
    };

    await processMessage(
      { author: { bot: true }, content: "https://x.com/u/status/1", reply: async () => {} },
      fakeDeps
    );
    await processMessage(
      {
        author: { bot: false },
        content: "lihat screenshot error ini guys",
        client: { user: { id: "777" } },
        attachments: [
          {
            url: "https://cdn.discordapp.com/attachments/1/shot.png",
            contentType: "image/png",
            size: 500 * 1024,
          },
        ],
        reference: { messageId: "123" },
        fetchReference: async () => ({
          attachments: [
            {
              url: "https://cdn.discordapp.com/attachments/1/ref.png",
              contentType: "image/png",
              size: 500 * 1024,
            },
          ],
        }),
        reply: async () => {},
      },
      fakeDeps
    );
    await processMessage(
      {
        author: { bot: false },
        content:
          "https://twitter.com/u/status/1 https://tenor.com/view/goku-123 https://klipy.com/gifs/begone-witch https://youtube.com",
        reply: async () => {},
      },
      fakeDeps
    );

    expect(fetchCalls).toBe(0);
    expect(convertCalls).toBe(0);
  });

  test("processes @bot user uploads with <= 4 MB & <= 20s limits, downscales uploaded GIFs to 160px, caps at 4 attachments, and supports reply + @bot", async () => {
    const uploadFiles = await Promise.all(
      Array.from({ length: 5 }, async (_, i) => {
        const p = join(tmpdir(), `fast-gif-up-${i}-${process.pid}.gif`);
        await writeFile(p, `GIF89a_${i}`);
        return p;
      })
    );

    const uploadedBatches: ReplyFile[][] = [];
    const convertedUrls: string[] = [];
    const resizedGifUrls: string[] = [];
    let directGifCalls = 0;

    // 1. Direct unnamed upload with <@777>:
    // - 5 MB photo (> 4 MB limit -> skipped immediately!)
    // - 18s 3 MB video (OK -> convertToGif)
    // - 22s 2 MB video (> 20s upload limit -> rejected!)
    // - img1 (4 MB exact -> OK -> convertImageToGif)
    // - big480p.gif (2 MB GIF -> OK -> resizeGif to 160px, NOT downloadDirectGif!)
    // - ignored5 (skipped due to max 4 valid media cap!)
    await processMessage(
      {
        author: { bot: false },
        content: "<@777>",
        client: { user: { id: "777" } },
        attachments: [
          {
            url: "https://cdn.discordapp.com/attachments/1/over5mb.png",
            contentType: "image/png",
            size: 5 * 1024 * 1024,
          },
          {
            url: "https://cdn.discordapp.com/attachments/1/ok18s.mp4",
            contentType: "video/mp4",
            size: 3 * 1024 * 1024,
            duration: 18.0,
          },
          {
            url: "https://cdn.discordapp.com/attachments/1/long22s.mp4",
            contentType: "video/mp4",
            size: 2 * 1024 * 1024,
            duration: 22.0,
          },
          {
            url: "https://cdn.discordapp.com/attachments/1/img1.png",
            contentType: "image/png",
            size: 4 * 1024 * 1024,
          },
          {
            url: "https://cdn.discordapp.com/attachments/1/big480p.gif",
            contentType: "image/gif",
            size: 2 * 1024 * 1024,
          },
          {
            url: "https://cdn.discordapp.com/attachments/1/ignored5.jpg",
            contentType: "image/jpeg",
            size: 100 * 1024,
          },
        ],
        reply: async (opts) => {
          uploadedBatches.push(opts.files);
        },
      },
      {
        downloadDirectGif: async () => {
          directGifCalls++;
          return { status: "ok", path: uploadFiles[4]! };
        },
        convertToGif: async (url) => {
          convertedUrls.push(url);
          return uploadFiles[0]!;
        },
        convertImageToGif: async (url) => {
          convertedUrls.push(url);
          return uploadFiles[1]!;
        },
        resizeGif: async (url) => {
          resizedGifUrls.push(url);
          return uploadFiles[2]!;
        },
      }
    );

    expect(directGifCalls).toBe(0);
    expect(convertedUrls).toEqual([
      "https://cdn.discordapp.com/attachments/1/ok18s.mp4",
      "https://cdn.discordapp.com/attachments/1/img1.png",
    ]);
    expect(resizedGifUrls).toEqual([
      "https://cdn.discordapp.com/attachments/1/big480p.gif",
    ]);
    expect(uploadedBatches).toEqual([[uploadFiles[0]!, uploadFiles[1]!, uploadFiles[2]!]]);
    expect(existsSync(uploadFiles[0]!)).toBe(false);
    expect(existsSync(uploadFiles[1]!)).toBe(false);
    expect(existsSync(uploadFiles[2]!)).toBe(false);

    // 2. Reply to another user's GIF + image message while tagging <@!777>
    const refBatches: ReplyFile[][] = [];
    await processMessage(
      {
        author: { bot: false },
        content: "<@!777>",
        client: { user: { id: "777" } },
        attachments: [],
        reference: { messageId: "555" },
        fetchReference: async () => ({
          author: { id: "888" },
          attachments: [
            {
              url: "https://cdn.discordapp.com/attachments/1/replied.jpg",
              contentType: "image/jpeg",
              size: 512 * 1024,
            },
            {
              url: "https://cdn.discordapp.com/attachments/1/replied_big.gif",
              contentType: "image/gif",
              size: 1024 * 1024,
            },
          ],
        }),
        reply: async (opts) => {
          refBatches.push(opts.files);
        },
      },
      {
        convertImageToGif: async () => uploadFiles[3]!,
        resizeGif: async () => uploadFiles[4]!,
      }
    );

    expect(refBatches).toEqual([[uploadFiles[3]!, uploadFiles[4]!]]);
    expect(existsSync(uploadFiles[3]!)).toBe(false);
    expect(existsSync(uploadFiles[4]!)).toBe(false);

    // 3. Deleted/inaccessible replied message does not crash
    await processMessage({
      author: { bot: false },
      content: "<@777>",
      client: { user: { id: "777" } },
      attachments: [],
      reference: { messageId: "deleted" },
      fetchReference: async () => {
        throw new Error("Unknown Message");
      },
      reply: async () => {},
    });
  });

  test("accepts link videos <= 25s without ffprobe when metadata has duration, rejects > 25s, and cleans up temp file", async () => {
    const tempGif1 = join(tmpdir(), `fast-gif-bot-1-${process.pid}.gif`);
    const tempGif2 = join(tmpdir(), `fast-gif-bot-2-${process.pid}.gif`);
    await writeFile(tempGif1, "GIF89a");
    await writeFile(tempGif2, "GIF89a");

    const uploadedFiles: ReplyFile[][] = [];
    let probeCalls = 0;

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

  test("converts static X images via convertImageToGif without ffprobe or video convertToGif", async () => {
    const imgGif = join(tmpdir(), `fast-gif-img-${process.pid}.gif`);
    await writeFile(imgGif, "GIF89a_IMG");

    let probeCalls = 0;
    let videoConvertCalls = 0;
    let imageConvertCalls = 0;
    const uploaded: ReplyFile[][] = [];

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

  test("processes both image and video from a mixed X/embed-fixer post and deduplicates same-tweet slide URLs", async () => {
    const gifPhoto = join(tmpdir(), `fast-gif-xmix-photo-${process.pid}.gif`);
    const gifVideo = join(tmpdir(), `fast-gif-xmix-video-${process.pid}.gif`);
    await writeFile(gifPhoto, "GIF89a_PHOTO");
    await writeFile(gifVideo, "GIF89a_VIDEO");

    let fetchCalls = 0;
    const imageInputs: string[] = [];
    const videoInputs: string[] = [];
    const replies: ReplyFile[][] = [];

    await processMessage(
      {
        author: { bot: false },
        content:
          "cek dua media ini https://cunnyx.com/u/status/888/photo/1 https://fixupx.com/u/status/888/video/2 https://fixvx.com/u/status/888",
        reply: async (opts) => {
          replies.push(opts.files);
        },
      },
      {
        fetchMediaFromUrl: async () => {
          fetchCalls++;
          return [
            {
              url: "https://pbs.twimg.com/media/mixed888.jpg?name=orig",
              isGif: false,
              isImage: true,
            },
            {
              url: "https://video.twimg.com/ext_tw_video/888/pu/vid/720x1280/mixed888.mp4",
              duration: 14.2,
              isGif: false,
              isImage: false,
            },
          ];
        },
        convertImageToGif: async (url) => {
          imageInputs.push(url);
          return gifPhoto;
        },
        convertToGif: async (url) => {
          videoInputs.push(url);
          return gifVideo;
        },
      }
    );

    expect(fetchCalls).toBe(1);
    expect(imageInputs).toEqual(["https://pbs.twimg.com/media/mixed888.jpg?name=orig"]);
    expect(videoInputs).toEqual([
      "https://video.twimg.com/ext_tw_video/888/pu/vid/720x1280/mixed888.mp4",
    ]);
    expect(replies).toEqual([[gifPhoto, gifVideo]]);
    expect(existsSync(gifPhoto)).toBe(false);
    expect(existsSync(gifVideo)).toBe(false);
  });

  test("downloads X GIFs directly without ffprobe/ffmpeg, skips oversized GIFs, and falls back to MP4 if unavailable", async () => {
    const directGif = join(tmpdir(), `fast-gif-direct-${process.pid}.gif`);
    const fallbackGif = join(tmpdir(), `fast-gif-fallback-${process.pid}.gif`);
    await writeFile(directGif, "GIF89a");
    await writeFile(fallbackGif, "GIF89a");

    const uploaded: ReplyFile[][] = [];
    let probeCalls = 0;
    let convertCalls = 0;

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

    // Direct GIF URL itself unavailable -> does not try ffprobe on .gif
    await processMessage(
      {
        author: { bot: false },
        content: "https://x.com/u/status/223",
        reply: async (opts) => {
          uploaded.push(opts.files);
        },
      },
      {
        fetchMediaFromUrl: async () => [
          {
            url: "https://gif.fxtwitter.com/tweet_video/OnlyGif.gif",
            isGif: true,
            isImage: false,
            gifUrl: "https://gif.fxtwitter.com/tweet_video/OnlyGif.gif",
          },
        ],
        downloadDirectGif: async () => ({ status: "unavailable" }),
      }
    );
    expect(uploaded).toEqual([[directGif]]);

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
    const uploadedBatches: ReplyFile[][] = [];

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
    const slideBatches: ReplyFile[][] = [];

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

  test("Sprint 5: names GIFs upfront via @bot <name> on uploads & links (while keeping passive links unnamed) without double-converting X OGP embeds", async () => {
    expect(formatReplyFiles(["/tmp/a.gif"], null, 1)).toEqual(["/tmp/a.gif"]);
    expect(formatReplyFiles(["/tmp/a.gif"], "kucing_joget", 1)).toEqual([
      { attachment: "/tmp/a.gif", name: "kucing_joget.gif" },
    ]);
    expect(formatReplyFiles(["/tmp/b.gif"], "kucing_joget", 11, 10)).toEqual([
      { attachment: "/tmp/b.gif", name: "kucing_joget-11.gif" },
    ]);

    const passiveLink = join(tmpdir(), `fast-gif-passive-link-${process.pid}.gif`);
    const linkMulti1 = join(tmpdir(), `fast-gif-rn-multi1-${process.pid}.gif`);
    const linkMulti2 = join(tmpdir(), `fast-gif-rn-multi2-${process.pid}.gif`);
    const uploadNamed = join(tmpdir(), `fast-gif-rn-upload-${process.pid}.gif`);
    const linkWithMention = join(tmpdir(), `fast-gif-rn-mention-link-${process.pid}.gif`);
    await Promise.all([
      writeFile(passiveLink, "GIF89a_1"),
      writeFile(linkMulti1, "GIF89a_2"),
      writeFile(linkMulti2, "GIF89a_3"),
      writeFile(uploadNamed, "GIF89a_4"),
      writeFile(linkWithMention, "GIF89a_5"),
    ]);

    const replies: ReplyFile[][] = [];

    // 1. Passive link with chat text (no @bot) -> stays unnamed string path
    await processMessage(
      {
        author: { bot: false },
        content: "kucing joget lucu https://x.com/u/status/901",
        client: { user: { id: "777" } },
        reply: async (opts) => {
          replies.push(opts.files);
        },
      },
      {
        fetchMediaFromUrl: async () => [
          {
            url: "https://video.twimg.com/901.mp4",
            duration: 8.5,
            isGif: false,
            isImage: false,
          },
        ],
        convertToGif: async () => passiveLink,
      }
    );

    // 2. Multi-asset link with <@777> kucing joget -> kucing_joget-1.gif, kucing_joget-2.gif
    await processMessage(
      {
        author: { bot: false },
        content: "<@777> kucing joget https://cunnyx.com/u/status/902",
        client: { user: { id: "777" } },
        reply: async (opts) => {
          replies.push(opts.files);
        },
      },
      {
        fetchMediaFromUrl: async () => [
          {
            url: "https://pbs.twimg.com/media/902.jpg",
            isGif: false,
            isImage: true,
          },
          {
            url: "https://video.twimg.com/902.mp4",
            duration: 10.0,
            isGif: false,
            isImage: false,
          },
        ],
        convertImageToGif: async () => linkMulti1,
        convertToGif: async () => linkMulti2,
      }
    );

    // 3. Direct upload with <@777> kucing_joget
    await processMessage(
      {
        author: { bot: false },
        content: "<@777> kucing_joget",
        client: { user: { id: "777" } },
        attachments: [
          {
            url: "https://cdn.discordapp.com/attachments/1/cat.png",
            contentType: "image/png",
            size: 256 * 1024,
          },
        ],
        reply: async (opts) => {
          replies.push(opts.files);
        },
      },
      {
        convertImageToGif: async () => uploadNamed,
      }
    );

    // 4. <@777> senyum_baik https://x.com/u/status/905 with unfurled X OGP embed -> skips OGP embed, runs X extractor once!
    let ogpImageConvertCalls = 0;
    await processMessage(
      {
        author: { bot: false },
        content: "<@777> senyum_baik https://x.com/u/status/905",
        client: { user: { id: "777" } },
        embeds: [
          {
            url: "https://x.com/u/status/905",
            data: { type: "rich" },
            thumbnail: { url: "https://pbs.twimg.com/media/ogp905.jpg" },
          },
        ],
        reply: async (opts) => {
          replies.push(opts.files);
        },
      },
      {
        fetchMediaFromUrl: async () => [
          {
            url: "https://video.twimg.com/905.mp4",
            duration: 5.0,
            isGif: false,
            isImage: false,
          },
        ],
        convertImageToGif: async () => {
          ogpImageConvertCalls++;
          return linkWithMention;
        },
        convertToGif: async () => linkWithMention,
      }
    );

    expect(ogpImageConvertCalls).toBe(0);
    expect(replies).toEqual([
      [passiveLink],
      [
        { attachment: linkMulti1, name: "kucing_joget-1.gif" },
        { attachment: linkMulti2, name: "kucing_joget-2.gif" },
      ],
      [{ attachment: uploadNamed, name: "kucing_joget.gif" }],
      [{ attachment: linkWithMention, name: "senyum_baik.gif" }],
    ]);
    expect(existsSync(passiveLink)).toBe(false);
    expect(existsSync(linkMulti1)).toBe(false);
    expect(existsSync(linkMulti2)).toBe(false);
    expect(existsSync(uploadNamed)).toBe(false);
    expect(existsSync(linkWithMention)).toBe(false);
  });

  test("Sprint 5: renames finished bot GIFs on reply @bot <name> via stream download with zero FFmpeg execution, and ignores bare @bot reply to bot", async () => {
    const streamedGif = join(tmpdir(), `fast-gif-stream-rn-${process.pid}.gif`);
    await writeFile(streamedGif, "GIF89a_STREAM");

    const streamedUrls: string[] = [];
    const replies: ReplyFile[][] = [];
    let ffmpegCalls = 0;

    const noFfmpegDeps = {
      downloadDirectGif: async (url: string) => {
        streamedUrls.push(url);
        return { status: "ok" as const, path: streamedGif };
      },
      resizeGif: async () => {
        ffmpegCalls++;
        return streamedGif;
      },
      convertToGif: async () => {
        ffmpegCalls++;
        return streamedGif;
      },
      convertImageToGif: async () => {
        ffmpegCalls++;
        return streamedGif;
      },
      getVideoDuration: async () => {
        ffmpegCalls++;
        return 5;
      },
    };

    // 1. Bare <@777> reply to bot's own GIF message without a name -> ignored (0 downloads, 0 replies)
    await processMessage(
      {
        author: { bot: false },
        content: "<@777>",
        client: { user: { id: "777" } },
        attachments: [],
        reference: { messageId: "bot-msg-1" },
        fetchReference: async () => ({
          author: { id: "777" },
          attachments: [
            {
              url: "https://cdn.discordapp.com/attachments/1/fast-gif-uuid.gif",
              contentType: "image/gif",
              size: 48 * 1024,
            },
          ],
        }),
        reply: async (opts) => {
          replies.push(opts.files);
        },
      },
      noFfmpegDeps
    );

    expect(streamedUrls).toHaveLength(0);
    expect(replies).toHaveLength(0);

    // 2. Reply <@777> kucing_joget to bot's own GIF message -> stream download + re-upload as kucing_joget.gif, zero FFmpeg!
    await processMessage(
      {
        author: { bot: false },
        content: "<@777> kucing_joget",
        client: { user: { id: "777" } },
        attachments: [],
        reference: { messageId: "bot-msg-1" },
        fetchReference: async () => ({
          author: { id: "777" },
          attachments: [
            {
              url: "https://cdn.discordapp.com/attachments/1/fast-gif-uuid.gif",
              contentType: "image/gif",
              size: 48 * 1024,
            },
          ],
        }),
        reply: async (opts) => {
          replies.push(opts.files);
        },
      },
      noFfmpegDeps
    );

    expect(ffmpegCalls).toBe(0);
    expect(streamedUrls).toEqual([
      "https://cdn.discordapp.com/attachments/1/fast-gif-uuid.gif",
    ]);
    expect(replies).toEqual([
      [{ attachment: streamedGif, name: "kucing_joget.gif" }],
    ]);
    expect(existsSync(streamedGif)).toBe(false);
  });

  test("Sprint 5: renames Discord Favorite GIFs, Tenor gifv embeds, Stickers (PNG/APNG/GIF), Forwarded snapshots, and managed bot Role mentions", async () => {
    const favStreamGif = join(tmpdir(), `fast-gif-fav-stream-${process.pid}.gif`);
    const tenorConvertedGif = join(tmpdir(), `fast-gif-fav-tenor-${process.pid}.gif`);
    const stickerGif = join(tmpdir(), `fast-gif-sticker-${process.pid}.gif`);
    const forwardedGif = join(tmpdir(), `fast-gif-forwarded-${process.pid}.gif`);
    await Promise.all([
      writeFile(favStreamGif, "GIF89a_FAV"),
      writeFile(tenorConvertedGif, "GIF89a_TENOR"),
      writeFile(stickerGif, "GIF89a_STICKER"),
      writeFile(forwardedGif, "GIF89a_FWD"),
    ]);

    const replies: ReplyFile[][] = [];
    const directStreamUrls: string[] = [];
    let favFfmpegCalls = 0;

    // 1. Reply <@777> senyum baik to a user's Favorited <=160px Discord CDN GIF (attachments === [])
    // Uses fresh embed.thumbnail.url & streams directly with ZERO FFmpeg!
    await processMessage(
      {
        author: { bot: false },
        content: "<@777> senyum baik",
        client: { user: { id: "777" } },
        attachments: [],
        reference: { messageId: "user-fav-1" },
        fetchReference: async () => ({
          author: { id: "888" },
          content: "https://cdn.discordapp.com/attachments/1/2/old.gif?ex=EXPIRED",
          attachments: [],
          embeds: [
            {
              url: "https://cdn.discordapp.com/attachments/1/2/old.gif?ex=EXPIRED",
              data: { type: "image" },
              thumbnail: {
                url: "https://cdn.discordapp.com/attachments/1/2/old.gif?ex=FRESH",
                width: 160,
                height: 160,
              },
            },
          ],
        }),
        reply: async (opts) => {
          replies.push(opts.files);
        },
      },
      {
        downloadDirectGif: async (url) => {
          directStreamUrls.push(url);
          return { status: "ok", path: favStreamGif };
        },
        resizeGif: async () => {
          favFfmpegCalls++;
          return favStreamGif;
        },
      }
    );

    expect(favFfmpegCalls).toBe(0);
    expect(directStreamUrls).toEqual([
      "https://cdn.discordapp.com/attachments/1/2/old.gif?ex=FRESH",
    ]);

    // 2. Reply via managed bot Role <@&999001> senyum baik to a Tenor gifv Favorite GIF -> converts MP4 to senyum_baik.gif!
    await processMessage(
      {
        author: { bot: false },
        content: "<@&999001> senyum baik",
        client: { user: { id: "777" } },
        mentions: {
          roles: [{ tags: { botId: "777" } }],
        },
        attachments: [],
        reference: { messageId: "user-tenor-1" },
        fetchReference: async () => ({
          author: { id: "888" },
          content: "https://tenor.com/view/senyum-baik-123",
          attachments: [],
          embeds: [
            {
              url: "https://tenor.com/view/senyum-baik-123",
              data: { type: "gifv" },
              video: { url: "https://media.tenor.com/abcAAAPo/senyum.mp4" },
              thumbnail: { url: "https://media.tenor.com/abcAAAAe/senyum.png" },
            },
          ],
        }),
        reply: async (opts) => {
          replies.push(opts.files);
        },
      },
      {
        getVideoDuration: async () => 3.2,
        convertToGif: async () => tenorConvertedGif,
      }
    );

    // 3. Reply <@777> senyum baik to an APNG Discord Sticker (attachments === [], stickers has format=2)
    const resizedStickerUrls: string[] = [];
    await processMessage(
      {
        author: { bot: false },
        content: "<@777> senyum baik",
        client: { user: { id: "777" } },
        attachments: [],
        reference: { messageId: "user-sticker-1" },
        fetchReference: async () => ({
          author: { id: "888" },
          content: "",
          attachments: [],
          stickers: [
            { url: "https://cdn.discordapp.com/stickers/555111.png", format: 2 },
          ],
        }),
        reply: async (opts) => {
          replies.push(opts.files);
        },
      },
      {
        resizeGif: async (url) => {
          resizedStickerUrls.push(url);
          return stickerGif;
        },
      }
    );
    expect(resizedStickerUrls).toEqual(["https://cdn.discordapp.com/stickers/555111.png"]);

    // 4. Reply <@777> senyum baik to a Forwarded message (messageSnapshots)
    await processMessage(
      {
        author: { bot: false },
        content: "<@777> senyum baik",
        client: { user: { id: "777" } },
        attachments: [],
        reference: { messageId: "user-fwd-1" },
        fetchReference: async () => ({
          author: { id: "888" },
          content: "",
          attachments: [],
          messageSnapshots: [
            {
              content: "",
              attachments: [
                {
                  url: "https://cdn.discordapp.com/attachments/1/2/fwd.png",
                  contentType: "image/png",
                  size: 120 * 1024,
                },
              ],
            },
          ],
        }),
        reply: async (opts) => {
          replies.push(opts.files);
        },
      },
      {
        convertImageToGif: async () => forwardedGif,
      }
    );

    expect(replies).toEqual([
      [{ attachment: favStreamGif, name: "senyum_baik.gif" }],
      [{ attachment: tenorConvertedGif, name: "senyum_baik.gif" }],
      [{ attachment: stickerGif, name: "senyum_baik.gif" }],
      [{ attachment: forwardedGif, name: "senyum_baik.gif" }],
    ]);
    expect(existsSync(favStreamGif)).toBe(false);
    expect(existsSync(tenorConvertedGif)).toBe(false);
    expect(existsSync(stickerGif)).toBe(false);
    expect(existsSync(forwardedGif)).toBe(false);
  });
});

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ReplyFile, processMessage } from "../src/bot";
import { fetchMediaFromUrl } from "../src/extractors";
import { getVideoDuration, resizeGif } from "../src/ffmpeg";
import { extractSupportedUrls, extractTwitterStatusId } from "../src/media";

const FX_WEBP = "https://gif.fxtwitter.com/tweet_video/HX4UbUnasAAhG3p.webp";
const TWIMG_MP4 = "https://video.twimg.com/tweet_video/HX4UbUnasAAhG3p.mp4";

describe("gif.fxtwitter.com X GIF links (dead 530 tunnel -> video.twimg.com)", () => {
  test("matches gif.fxtwitter.com/tweet_video links as supported URLs without treating them as status IDs", () => {
    expect(extractSupportedUrls(`lol ${FX_WEBP} wkwk`)).toEqual([FX_WEBP]);
    expect(
      extractSupportedUrls("https://gif.fxtwitter.com/tweet_video/abc_1-Z.gif.")
    ).toEqual(["https://gif.fxtwitter.com/tweet_video/abc_1-Z.gif"]);
    expect(extractSupportedUrls("https://gif.fxtwitter.com/other/abc.webp")).toEqual([]);
    expect(extractTwitterStatusId(FX_WEBP)).toBeNull();
  });

  test("router rewrites .webp/.gif/.mp4 to the official video.twimg.com MP4 as an animated GIF source (no network)", async () => {
    for (const ext of ["webp", "gif", "mp4"]) {
      expect(
        await fetchMediaFromUrl(
          `https://gif.fxtwitter.com/tweet_video/HX4UbUnasAAhG3p.${ext}?x=1`
        )
      ).toEqual([{ url: TWIMG_MP4, isGif: true, isImage: false }]);
    }
    expect(await fetchMediaFromUrl("https://gif.fxtwitter.com/tweet_video/")).toEqual([]);
  });

  test("converts pasted links passively and names them on @bot / reply @bot <name> (incl. replies to x.com link messages)", async () => {
    const outGif = join(tmpdir(), `fast-gif-fxgif-${process.pid}.gif`);
    const replies: ReplyFile[][] = [];
    const resized: string[] = [];
    const reply = async (opts: { files: ReplyFile[] }) => {
      replies.push(opts.files);
    };
    const deps = {
      resizeGif: async (url: string) => {
        resized.push(url);
        await writeFile(outGif, "GIF89a_FX");
        return outGif;
      },
    };

    // 1. Passive paste
    await processMessage({ author: { bot: false }, content: FX_WEBP, reply }, deps);

    // 2. Reply @bot <name> to a Favorited gif.fxtwitter.com embed message
    await processMessage(
      {
        author: { bot: false },
        content: "<@777> senyum baik",
        client: { user: { id: "777" } },
        reference: { messageId: "fav-fx" },
        fetchReference: async () => ({
          author: { id: "888" },
          content: FX_WEBP,
          embeds: [{ url: FX_WEBP, thumbnail: { url: FX_WEBP, width: 480 } }],
        }),
        reply,
      },
      deps
    );

    // 3. Reply @bot <name> to a message containing an x.com status link
    const resolved: string[] = [];
    await processMessage(
      {
        author: { bot: false },
        content: "<@777> kucing",
        client: { user: { id: "777" } },
        reference: { messageId: "x-link" },
        fetchReference: async () => ({
          author: { id: "888" },
          content: "https://x.com/meeeooowch/status/2129294964479680750",
        }),
        reply,
      },
      {
        ...deps,
        fetchMediaFromUrl: async (url: string) => {
          resolved.push(url);
          return [{ url: TWIMG_MP4, isGif: true, isImage: false }];
        },
      }
    );

    expect(resolved).toEqual(["https://x.com/meeeooowch/status/2129294964479680750"]);
    expect(resized).toEqual([TWIMG_MP4, TWIMG_MP4, TWIMG_MP4]);
    expect(replies).toEqual([
      [outGif],
      [{ attachment: outGif, name: "senyum_baik.gif" }],
      [{ attachment: outGif, name: "kucing.gif" }],
    ]);
    expect(existsSync(outGif)).toBe(false);
  });

  test("keeps all frames of <1s X GIF MP4s (resizeGif) instead of 10 FPS convertToGif when gif pass-through is unavailable", async () => {
    const outGif = join(tmpdir(), `fast-gif-micro-${process.pid}.gif`);
    const calls: string[] = [];
    const replies: ReplyFile[][] = [];

    await processMessage(
      {
        author: { bot: false },
        content: "https://x.com/meeeooowch/status/2129294964479680750",
        reply: async (opts) => {
          replies.push(opts.files);
        },
      },
      {
        fetchMediaFromUrl: async () => [
          {
            url: TWIMG_MP4,
            gifUrl: FX_WEBP.replace(".webp", ".gif"),
            isGif: true,
            isImage: false,
          },
        ],
        downloadDirectGif: async () => ({ status: "unavailable" }),
        getVideoDuration: async () => 0.1,
        convertToGif: async () => {
          calls.push("convertToGif");
          return outGif;
        },
        resizeGif: async () => {
          calls.push("resizeGif");
          await writeFile(outGif, "GIF89a_MICRO");
          return outGif;
        },
      }
    );

    expect(calls).toEqual(["resizeGif"]);
    expect(replies).toEqual([[outGif]]);
    expect(existsSync(outGif)).toBe(false);
  });
});

describe("resizeGif 8s cap", () => {
  const long12sMp4 = join(tmpdir(), `fast-gif-resize-12s-${process.pid}.mp4`);
  const outGif = join(tmpdir(), `fast-gif-resize-12s-out-${process.pid}.gif`);

  beforeAll(async () => {
    const proc = Bun.spawn([
      "ffmpeg", "-y", "-v", "error", "-f", "lavfi",
      "-i", "color=c=black:s=320x180:d=12:r=10",
      "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
      long12sMp4,
    ]);
    if ((await proc.exited) !== 0) throw new Error("fixture failed");
  });

  afterAll(async () => {
    await Promise.all([long12sMp4, outGif].map((p) => rm(p, { force: true })));
  });

  test("trims long animated inputs (e.g. X GIF MP4s) to the first 8 seconds", async () => {
    await resizeGif(long12sMp4, outGif);
    const duration = await getVideoDuration(outGif);
    expect(duration).toBeGreaterThanOrEqual(7.8);
    expect(duration).toBeLessThanOrEqual(8.2);
  });
});

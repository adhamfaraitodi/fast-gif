import { describe, expect, test } from "bun:test";
import {
  MAX_GIF_BYTES,
  MAX_GIF_NAME_LENGTH,
  MAX_UPLOAD_ATTACHMENTS,
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_DURATION_SECONDS,
  extractBotGifMedia,
  extractGifName,
  extractSupportedUrls,
  extractTwitterStatusId,
  extractTwitterUrls,
  extractUploadedMedia,
  isValidDuration,
  sanitizeGifName,
} from "../src/media";

describe("URL Regex Extraction (X + Embed Fixers, TikTok, Instagram & Facebook)", () => {
  test("isolates X (x.com, fixupx.com, cunnyx.com, fixvx.com), TikTok, Instagram, and Facebook URLs surrounded by text", () => {
    const text = [
      "Check https://x.com/user/status/123!",
      "mix1 https://fixupx.com/user/status/321/photo/1!",
      "mix2 https://g.fixupx.com/user/status/322",
      "mix3 https://cunnyx.com/user/status/323/video/2!",
      "mix4 https://fixvx.com/user/status/325",
      "and https://vt.tiktok.com/ZSYabc123/",
      "plus (https://www.tiktok.com/@u/video/987)!",
      "and ||https://mobile.x.com/u/status/456||",
      "reel1 https://www.instagram.com/reel/DRIwnlcko1Y/?igsh=abc!",
      "reel2 <https://instagram.com/reels/CmXl7Usr6ww/>",
      "reel3 https://www.instagram.com/nasa/reel/C9tQN85vix-/",
      "reel4 https://www.instagram.com/share/reel/BAK123xyz/",
      "post1 https://www.instagram.com/p/DZxvMgyH8yR/?img_index=1!",
      "post2 https://www.instagram.com/natgeo/p/DLNsnpUTdVS/",
      "post3 https://www.instagram.com/share/p/BAK999post/",
      "fb1 https://www.facebook.com/share/r/1JiMudVVyX/!",
      "fb2 https://www.facebook.com/reel/2219749265621764",
      "fb3 https://www.facebook.com/watch/?v=987654321",
      "fb4 https://fb.watch/abcXYZ123/",
    ].join(" ");

    expect(extractSupportedUrls(text)).toEqual([
      "https://x.com/user/status/123",
      "https://fixupx.com/user/status/321/photo/1",
      "https://g.fixupx.com/user/status/322",
      "https://cunnyx.com/user/status/323/video/2",
      "https://fixvx.com/user/status/325",
      "https://vt.tiktok.com/ZSYabc123/",
      "https://www.tiktok.com/@u/video/987",
      "https://mobile.x.com/u/status/456",
      "https://www.instagram.com/reel/DRIwnlcko1Y/?igsh=abc",
      "https://instagram.com/reels/CmXl7Usr6ww/",
      "https://www.instagram.com/nasa/reel/C9tQN85vix-/",
      "https://www.instagram.com/share/reel/BAK123xyz/",
      "https://www.instagram.com/p/DZxvMgyH8yR/?img_index=1",
      "https://www.instagram.com/natgeo/p/DLNsnpUTdVS/",
      "https://www.instagram.com/share/p/BAK999post/",
      "https://www.facebook.com/share/r/1JiMudVVyX/",
      "https://www.facebook.com/reel/2219749265621764",
      "https://www.facebook.com/watch/?v=987654321",
      "https://fb.watch/abcXYZ123/",
    ]);
  });

  test("drops twitter.com and ignores Tenor, Klipy, plain chat, and lookalike domains", () => {
    expect(
      extractTwitterUrls(
        "Look (https://x.com/jack/status/20?s=20)!,; https://cunnyx.com/jack/status/21! https://fixvx.com/jack/status/22 https://twitter.com/jack/status/99"
      )
    ).toEqual([
      "https://x.com/jack/status/20?s=20",
      "https://cunnyx.com/jack/status/21",
      "https://fixvx.com/jack/status/22",
    ]);
    expect(extractSupportedUrls("UPPER HTTPS://X.COM/u/status/777!")).toEqual([
      "HTTPS://X.COM/u/status/777",
    ]);

    expect(extractSupportedUrls("")).toEqual([]);
    expect(extractSupportedUrls("plain chat message without any scheme")).toEqual([]);
    expect(
      extractSupportedUrls(
        [
          "https://twitter.com/user/status/123",
          "https://mobile.twitter.com/user/status/456",
          "https://www.twitter.com/user/status/789",
          "https://fxtwitter.com/user/status/123",
          "https://vxtwitter.com/user/status/123",
          "https://tenor.com/view/anime-goku-gif-8246706",
          "https://media1.tenor.com/m/abcAAAAC/cat.gif",
          "https://klipy.com/gifs/begone-witch",
          "https://static2.klipy.com/ii/hash/93/b8/id.gif",
          "https://www.instagram.com/nasa/",
          "https://www.instagram.com/stories/nasa/12345/",
          "https://fakeinstagram.com/reel/DRIwnlcko1Y/",
          "https://www.facebook.com/zuck",
          "https://fakefacebook.com/share/r/1JiMudVVyX/",
          "https://notx.com/a",
          "https://fakecunnyx.com/u/status/1",
          "https://youtube.com/watch?v=1",
        ].join(" ")
      )
    ).toEqual([]);
  });

  test("deduplicates identical URLs and extracts canonical X status IDs across x/fixupx/cunnyx/fixvx only", () => {
    const text =
      "https://vm.tiktok.com/abc https://x.com/u/status/1 https://vm.tiktok.com/abc!";
    expect(extractSupportedUrls(text)).toEqual([
      "https://vm.tiktok.com/abc",
      "https://x.com/u/status/1",
    ]);

    expect(extractTwitterStatusId("https://x.com/u/status/98765/photo/1")).toBe("98765");
    expect(extractTwitterStatusId("https://g.fixupx.com/i/statuses/98765?s=20")).toBe("98765");
    expect(extractTwitterStatusId("https://cunnyx.com/u/status/98765/video/2")).toBe("98765");
    expect(extractTwitterStatusId("https://fixvx.com/u/status/555")).toBe("555");
    expect(extractTwitterStatusId("https://twitter.com/u/status/98765")).toBeNull();
    expect(extractTwitterStatusId("https://x.com/elonmusk")).toBeNull();
    expect(extractTwitterStatusId("https://www.tiktok.com/@u/video/98765")).toBeNull();
    expect(extractTwitterStatusId("not-a-url")).toBeNull();
  });
});

describe("Duration Validation (<= 25s link input, <= 20s user upload)", () => {
  test("accepts positive durations up to exact 25.0s for links and 20.0s for user uploads", () => {
    expect(isValidDuration(0.05)).toBe(true);
    expect(isValidDuration(8.0)).toBe(true);
    expect(isValidDuration(20.0)).toBe(true);
    expect(isValidDuration(24.999)).toBe(true);
    expect(isValidDuration(25)).toBe(true);

    expect(MAX_UPLOAD_DURATION_SECONDS).toBe(20);
    expect(isValidDuration(19.99, MAX_UPLOAD_DURATION_SECONDS)).toBe(true);
    expect(isValidDuration(20, MAX_UPLOAD_DURATION_SECONDS)).toBe(true);
    expect(isValidDuration(20.001, MAX_UPLOAD_DURATION_SECONDS)).toBe(false);
    expect(isValidDuration(24, MAX_UPLOAD_DURATION_SECONDS)).toBe(false);
  });

  test("rejects > 25s, zero, negative, NaN, and Infinity", () => {
    expect(isValidDuration(25.001)).toBe(false);
    expect(isValidDuration(25.1)).toBe(false);
    expect(isValidDuration(120)).toBe(false);
    expect(isValidDuration(0)).toBe(false);
    expect(isValidDuration(-0)).toBe(false);
    expect(isValidDuration(-1)).toBe(false);
    expect(isValidDuration(Number.NaN)).toBe(false);
    expect(isValidDuration(Number.POSITIVE_INFINITY)).toBe(false);
    expect(isValidDuration(Number.NEGATIVE_INFINITY)).toBe(false);
  });
});

describe("User Uploaded Attachment Extraction (Max 4 Media Items, <= 4 MB Each)", () => {
  test("classifies images, GIFs (marked for 160px resize), and videos, enforces <= 4 MB per asset, ignores non-media, and caps at 4", () => {
    expect(MAX_UPLOAD_ATTACHMENTS).toBe(4);
    expect(MAX_UPLOAD_BYTES).toBe(4 * 1024 * 1024);

    const parsed = extractUploadedMedia([
      { url: "https://cdn.discordapp.com/attachments/1/doc.pdf", contentType: "application/pdf", size: 1024 },
      { url: "https://cdn.discordapp.com/attachments/1/song.mp3", contentType: "audio/mpeg", size: 1024 },
      { url: "https://cdn.discordapp.com/attachments/1/icon.svg", contentType: "image/svg+xml", size: 1024 },
      { url: "file:///etc/passwd", contentType: "image/png", size: 1024 },
      {
        url: "https://cdn.discordapp.com/attachments/1/empty.png",
        contentType: "image/png",
        size: 0,
      },
      {
        url: "https://cdn.discordapp.com/attachments/1/over4mb.mp4",
        contentType: "video/mp4",
        size: 4 * 1024 * 1024 + 1,
        duration: 5,
      },
      {
        url: "https://cdn.discordapp.com/attachments/1/pic.png?ex=1",
        contentType: "image/png",
        size: 4 * 1024 * 1024,
      },
      {
        // Uploaded GIF -> no gifUrl pass-through so bot downscales to 160px!
        url: "https://cdn.discordapp.com/attachments/1/anim.gif",
        contentType: "image/gif",
        size: 2 * 1024 * 1024,
      },
      {
        url: "https://cdn.discordapp.com/attachments/1/clip.mov",
        contentType: "video/quicktime; charset=binary",
        size: 3 * 1024 * 1024,
        duration: 14.5,
      },
      {
        url: "https://cdn.discordapp.com/attachments/1/unknown_blob",
        contentType: "application/octet-stream",
        name: "photo4.webp",
        size: 512 * 1024,
      },
      {
        url: "https://cdn.discordapp.com/attachments/1/extra5.jpg",
        contentType: "image/jpeg",
        size: 100 * 1024,
      },
    ]);

    expect(parsed).toEqual([
      {
        url: "https://cdn.discordapp.com/attachments/1/pic.png?ex=1",
        isGif: false,
        isImage: true,
      },
      {
        url: "https://cdn.discordapp.com/attachments/1/anim.gif",
        isGif: true,
        isImage: false,
      },
      {
        url: "https://cdn.discordapp.com/attachments/1/clip.mov",
        duration: 14.5,
        isGif: false,
        isImage: false,
      },
      {
        // Uploaded WebP (static or animated) -> resizeGif path, keeps animation
        url: "https://cdn.discordapp.com/attachments/1/unknown_blob",
        isGif: true,
        isImage: false,
      },
    ]);
  });

  test("routes image/webp uploads (static or animated emoji) to the GIF resize path", () => {
    expect(
      extractUploadedMedia([
        {
          url: "https://cdn.discordapp.com/emojis/123.webp?animated=true",
          contentType: "image/webp",
          size: 40 * 1024,
        },
      ])
    ).toEqual([
      {
        url: "https://cdn.discordapp.com/emojis/123.webp?animated=true",
        isGif: true,
        isImage: false,
      },
    ]);
  });
});

describe("Sprint 5: Custom GIF Naming (-rn & @bot) & Bot GIF Stream Extraction", () => {
  test("sanitizeGifName normalizes spaces & symbols, strips .gif suffix & traversal, caps at 64 chars, and rejects empty names", () => {
    expect(MAX_GIF_NAME_LENGTH).toBe(64);
    expect(sanitizeGifName("kucing_joget")).toBe("kucing_joget");
    expect(sanitizeGifName("  kucing joget lucu  ")).toBe("kucing_joget_lucu");
    expect(sanitizeGifName('"kucing-joget.GIF"')).toBe("kucing-joget");
    expect(sanitizeGifName("../../../etc/passwd.gif")).toBe("etc_passwd");
    expect(sanitizeGifName("wuthering_鳴潮_1")).toBe("wuthering_鳴潮_1");
    expect(sanitizeGifName("x".repeat(90))).toBe("x".repeat(64));
    expect(sanitizeGifName("")).toBeNull();
    expect(sanitizeGifName("   .gif  ")).toBeNull();
    expect(sanitizeGifName("!!!???")).toBeNull();
  });

  test("extractGifName parses -rn flag on link messages while ignoring URLs with -rn, plain chat, and dangling -rn", () => {
    expect(
      extractGifName("https://x.com/u/status/123 -rn kucing_joget")
    ).toBe("kucing_joget");
    expect(
      extractGifName("liat ini https://x.com/u/status/123 -rn kucing joget")
    ).toBe("kucing_joget");
    expect(
      extractGifName('-rn "kucing joget" https://fixupx.com/u/status/123')
    ).toBe("kucing_joget");
    expect(
      extractGifName("-RN kucing-joget.gif https://cunnyx.com/u/status/123")
    ).toBe("kucing-joget");

    // Must ignore plain chat around URLs and -rn substrings inside URLs/words
    expect(
      extractGifName("eh liat ini kocak banget https://x.com/u/status/123")
    ).toBeNull();
    expect(
      extractGifName("https://www.instagram.com/reel/C9t-rn_vix-/?ref=a-rn-b")
    ).toBeNull();
    expect(
      extractGifName("learn-rn tutorial https://x.com/u/status/123")
    ).toBeNull();
    expect(extractGifName("https://x.com/u/status/123 -rn   ")).toBeNull();
  });

  test("extractGifName with allowBareText=true parses @bot <name> for uploads & bot-reply renames", () => {
    expect(extractGifName("<@777> kucing_joget", true)).toBe("kucing_joget");
    expect(extractGifName("<@!777> kucing joget.gif", true)).toBe("kucing_joget");
    expect(extractGifName("<@777> -rn kucing_joget", true)).toBe("kucing_joget");
    expect(
      extractGifName("<@777> kucing_joget https://x.com/u/status/123", true)
    ).toBe("kucing_joget");

    // Bare @bot or dangling -rn returns null
    expect(extractGifName("<@777>", true)).toBeNull();
    expect(extractGifName("<@!777>   ", true)).toBeNull();
    expect(extractGifName("<@777> -rn", true)).toBeNull();
  });

  test("extractBotGifMedia selects valid HTTP .gif attachments <= 10 MB with direct gifUrl pass-through", () => {
    expect(
      extractBotGifMedia([
        {
          url: "https://cdn.discordapp.com/attachments/1/fast-gif-1.gif?ex=1",
          contentType: "image/gif",
          size: 85 * 1024,
        },
        {
          url: "https://cdn.discordapp.com/attachments/1/fast-gif-2.gif",
          contentType: "application/octet-stream",
          name: "fast-gif-2.gif",
          size: MAX_GIF_BYTES,
        },
        {
          url: "https://cdn.discordapp.com/attachments/1/too-huge.gif",
          contentType: "image/gif",
          size: MAX_GIF_BYTES + 1,
        },
        {
          url: "https://cdn.discordapp.com/attachments/1/not-gif.png",
          contentType: "image/png",
          size: 20 * 1024,
        },
        {
          url: "file:///tmp/local.gif",
          contentType: "image/gif",
          size: 1024,
        },
      ])
    ).toEqual([
      {
        url: "https://cdn.discordapp.com/attachments/1/fast-gif-1.gif?ex=1",
        gifUrl: "https://cdn.discordapp.com/attachments/1/fast-gif-1.gif?ex=1",
        isGif: true,
        isImage: false,
      },
      {
        url: "https://cdn.discordapp.com/attachments/1/fast-gif-2.gif",
        gifUrl: "https://cdn.discordapp.com/attachments/1/fast-gif-2.gif",
        isGif: true,
        isImage: false,
      },
    ]);
  });
});

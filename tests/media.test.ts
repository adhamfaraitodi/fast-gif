import { describe, expect, test } from "bun:test";
import {
  GIF_SIZE_PRESETS,
  MAX_GIF_NAME_LENGTH,
  MAX_UPLOAD_ATTACHMENTS,
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_DURATION_SECONDS,
  MAX_VIDEO_GIF_BYTES,
  extractBotGifMedia,
  extractEmbeddedMedia,
  extractGifName,
  extractStickerMedia,
  extractSupportedUrls,
  extractTwitterStatusId,
  extractTwitterUrls,
  extractUploadedMedia,
  isValidDuration,
  parseGifCommand,
  sanitizeGifName,
} from "../src/media";

describe("URL Regex Extraction (X + Embed Fixers, TikTok, Instagram & Facebook)", () => {
  test("isolates X (x.com, fixupx.com, cunnyx.com, fixvx.com), TikTok, Instagram, and Facebook URLs surrounded by text", () => {
    const msg = [
      "cek ini ||https://x.com/i/status/1234567890||",
      "<https://fixupx.com/u/status/555>",
      "https://cunnyx.com/Are_A_R/status/2129340403401072809?a=SVvglQsvylv7zj4xP2o&s=19!",
      "(https://fixvx.com/u/status/777),",
      "sama https://vt.tiktok.com/ZSYaBcDeF/,",
      "(https://www.tiktok.com/@creator/video/7345678901234567890?is_from_webapp=1)!",
      "ig reel: https://www.instagram.com/reel/DRIwnlcko1Y/?igsh=abc,",
      "ig post: https://www.instagram.com/p/C9t2vixy123/?img_index=2!",
      "ig user post: https://instagram.com/natgeo/p/ABC_def-99/.",
      "ig share: https://www.instagram.com/share/p/BAJ123xyz/",
      "fb share reel: https://www.facebook.com/share/r/1JiMudVVyX/!",
      "fb share video: https://www.facebook.com/share/v/1AbCdEfGh/",
      "fb share post: https://m.facebook.com/share/p/1XyZ987/",
      "fb reel: https://www.facebook.com/reel/2219749265621764,",
      "fb watch: https://www.facebook.com/watch/?v=987654321.",
      "fb short: https://fb.watch/abcXYZ123/!",
    ].join(" ");

    expect(extractSupportedUrls(msg)).toEqual([
      "https://x.com/i/status/1234567890",
      "https://fixupx.com/u/status/555",
      "https://cunnyx.com/Are_A_R/status/2129340403401072809?a=SVvglQsvylv7zj4xP2o&s=19",
      "https://fixvx.com/u/status/777",
      "https://vt.tiktok.com/ZSYaBcDeF/",
      "https://www.tiktok.com/@creator/video/7345678901234567890?is_from_webapp=1",
      "https://www.instagram.com/reel/DRIwnlcko1Y/?igsh=abc",
      "https://www.instagram.com/p/C9t2vixy123/?img_index=2",
      "https://instagram.com/natgeo/p/ABC_def-99/",
      "https://www.instagram.com/share/p/BAJ123xyz/",
      "https://www.facebook.com/share/r/1JiMudVVyX/",
      "https://www.facebook.com/share/v/1AbCdEfGh/",
      "https://m.facebook.com/share/p/1XyZ987/",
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
  test("classifies images, GIFs (marked for resize), and videos, enforces <= 4 MB per asset, ignores non-media, and caps at 4", () => {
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
        // Uploaded GIF -> no gifUrl pass-through so bot downscales!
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

  test("routes image/webp uploads (static or animated emoji) and octet-stream filename fallbacks cleanly", () => {
    expect(
      extractUploadedMedia([
        {
          url: "https://cdn.discordapp.com/emojis/123.webp?animated=true",
          contentType: "image/webp",
          size: 40 * 1024,
        },
        {
          url: "https://cdn.discordapp.com/attachments/1/raw_pic",
          contentType: "application/octet-stream",
          name: "snap.jpg",
          size: 80 * 1024,
        },
        {
          url: "https://cdn.discordapp.com/attachments/1/raw_vid",
          contentType: "application/octet-stream",
          name: "clip.mp4",
          size: 200 * 1024,
          duration: 0,
        },
      ])
    ).toEqual([
      {
        url: "https://cdn.discordapp.com/emojis/123.webp?animated=true",
        isGif: true,
        isImage: false,
      },
      {
        url: "https://cdn.discordapp.com/attachments/1/raw_pic",
        isGif: false,
        isImage: true,
      },
      {
        url: "https://cdn.discordapp.com/attachments/1/raw_vid",
        isGif: false,
        isImage: false,
      },
    ]);
  });
});

describe("Sprint 5: Custom GIF Naming (@bot), Bot GIF Stream, Stickers & Favorite Embeds", () => {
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

  test("extractGifName parses @bot <name> & <@&roleId> <name>, strips URLs/mentions, and returns null on bare mentions", () => {
    expect(extractGifName("<@777> kucing_joget")).toBe("kucing_joget");
    expect(extractGifName("<@!777> kucing joget.gif")).toBe("kucing_joget");
    expect(extractGifName("<@&999001> senyum baik")).toBe("senyum_baik");
    expect(extractGifName('<@777> "kucing joget"\nbaris kedua')).toBe("kucing_joget");
    expect(extractGifName("<@777> kucing_joget ||https://x.com/u/status/1||")).toBe(
      "kucing_joget"
    );

    // Bare mention or mention + URL only -> null
    expect(extractGifName("<@777>")).toBeNull();
    expect(extractGifName("  <@!777>   ")).toBeNull();
    expect(extractGifName("<@777> https://x.com/u/status/1")).toBeNull();
  });

  test("extractBotGifMedia selects valid HTTP .gif attachments <= 10 MB with direct gifUrl pass-through", () => {
    const botMedia = extractBotGifMedia([
      {
        url: "https://cdn.discordapp.com/attachments/1/fast-gif-1.gif?ex=abc",
        contentType: "image/gif",
        size: 120 * 1024,
      },
      {
        url: "https://cdn.discordapp.com/attachments/1/blob",
        contentType: "application/octet-stream",
        name: "fast-gif-2.gif",
        size: 85 * 1024,
      },
      {
        // Too large (> 10 MB) -> skipped
        url: "https://cdn.discordapp.com/attachments/1/huge.gif",
        contentType: "image/gif",
        size: 10 * 1024 * 1024 + 1,
      },
      {
        // Non-GIF -> skipped
        url: "https://cdn.discordapp.com/attachments/1/pic.png",
        contentType: "image/png",
        size: 50 * 1024,
      },
      {
        // Non-HTTP -> skipped
        url: "file:///tmp/local.gif",
        contentType: "image/gif",
        size: 50 * 1024,
      },
    ]);

    expect(botMedia).toEqual([
      {
        url: "https://cdn.discordapp.com/attachments/1/fast-gif-1.gif?ex=abc",
        gifUrl: "https://cdn.discordapp.com/attachments/1/fast-gif-1.gif?ex=abc",
        isGif: true,
        isImage: false,
      },
      {
        url: "https://cdn.discordapp.com/attachments/1/blob",
        gifUrl: "https://cdn.discordapp.com/attachments/1/blob",
        isGif: true,
        isImage: false,
      },
    ]);
  });

  test("extractStickerMedia handles PNG (1), APNG (2), and GIF (4) stickers while skipping Lottie (3)", () => {
    expect(
      extractStickerMedia([
        { url: "https://cdn.discordapp.com/stickers/101.png", format: 1 },
        { url: "https://cdn.discordapp.com/stickers/102.png", format: 2 },
        { url: "https://cdn.discordapp.com/stickers/103.json", format: 3 },
        { url: "https://media.discordapp.net/stickers/104.gif", format: 4 },
        { url: "file:///tmp/bad.png", format: 1 },
      ])
    ).toEqual([
      { url: "https://cdn.discordapp.com/stickers/101.png", isGif: false, isImage: true },
      { url: "https://cdn.discordapp.com/stickers/102.png", isGif: true, isImage: false },
      { url: "https://media.discordapp.net/stickers/104.gif", isGif: true, isImage: false },
    ]);
  });

  test("extractEmbeddedMedia resolves Discord Favorite GIF embeds (preferring refreshed URLs & zero-FFmpeg <=160px), Tenor gifv embeds, and content fallbacks", () => {
    // 1. Favorited <=160px Discord CDN GIF: uses freshly signed embed.thumbnail.url + direct gifUrl (zero FFmpeg!)
    expect(
      extractEmbeddedMedia(
        [
          {
            url: "https://cdn.discordapp.com/attachments/1/2/senyum.gif?ex=EXPIRED",
            data: { type: "image" },
            thumbnail: {
              url: "https://cdn.discordapp.com/attachments/1/2/senyum.gif?ex=FRESH",
              proxyURL: "https://media.discordapp.net/attachments/1/2/senyum.gif?ex=FRESH",
              width: 160,
              height: 160,
            },
          },
        ],
        "https://cdn.discordapp.com/attachments/1/2/senyum.gif?ex=EXPIRED"
      )
    ).toEqual([
      {
        url: "https://cdn.discordapp.com/attachments/1/2/senyum.gif?ex=FRESH",
        gifUrl: "https://cdn.discordapp.com/attachments/1/2/senyum.gif?ex=FRESH",
        isGif: true,
        isImage: false,
      },
    ]);

    // 2. Favorited >160px GIF + Tenor gifv MP4 + static image embed (while skipping YouTube iframe & X OGP embeds)
    expect(
      extractEmbeddedMedia([
        {
          url: "https://x.com/u/status/123",
          data: { type: "rich" },
          image: { url: "https://pbs.twimg.com/media/skip_x_ogp.jpg" },
        },
        {
          url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
          data: { type: "video" },
          video: { url: "https://www.youtube.com/embed/dQw4w9WgXcQ" },
        },
        {
          url: "https://tenor.com/view/senyum-baik-123",
          data: { type: "gifv" },
          video: {
            url: "https://media.tenor.com/abcAAAPo/senyum.mp4",
            proxyURL: "https://images-ext-1.discordapp.net/external/abc/senyum.mp4",
          },
          thumbnail: { url: "https://media.tenor.com/abcAAAAe/senyum.png" },
        },
        {
          url: "https://cdn.discordapp.com/attachments/1/2/big480.gif?ex=FRESH",
          data: { type: "image" },
          thumbnail: {
            url: "https://cdn.discordapp.com/attachments/1/2/big480.gif?ex=FRESH",
            width: 480,
            height: 480,
          },
        },
        {
          data: { type: "image" },
          image: { url: "https://cdn.discordapp.com/attachments/1/2/pic.png?ex=FRESH" },
        },
      ])
    ).toEqual([
      {
        url: "https://media.tenor.com/abcAAAPo/senyum.mp4",
        isGif: false,
        isImage: false,
      },
      {
        url: "https://cdn.discordapp.com/attachments/1/2/big480.gif?ex=FRESH",
        isGif: true,
        isImage: false,
      },
      {
        url: "https://cdn.discordapp.com/attachments/1/2/pic.png?ex=FRESH",
        isGif: false,
        isImage: true,
      },
    ]);

    // 3. Fallback when embeds === [] (unfurl pending): extracts direct CDN / media URLs from content, skipping X/TikTok
    expect(
      extractEmbeddedMedia(
        [],
        [
          "https://cdn.discordapp.com/attachments/1/2/fast-gif-a1b2c3d4.gif?ex=1",
          "https://media.discordapp.net/attachments/1/2/other.webp?width=320",
          "https://cdn.discordapp.com/attachments/1/2/static.jpg?ex=1",
          "https://cdn.discordapp.com/attachments/1/2/clip.mp4?ex=1",
          "https://x.com/u/status/999",
        ].join(" ")
      )
    ).toEqual([
      {
        url: "https://cdn.discordapp.com/attachments/1/2/fast-gif-a1b2c3d4.gif?ex=1",
        gifUrl: "https://cdn.discordapp.com/attachments/1/2/fast-gif-a1b2c3d4.gif?ex=1",
        isGif: true,
        isImage: false,
      },
      {
        url: "https://media.discordapp.net/attachments/1/2/other.webp?width=320",
        isGif: true,
        isImage: false,
      },
      {
        url: "https://cdn.discordapp.com/attachments/1/2/static.jpg?ex=1",
        isGif: false,
        isImage: true,
      },
      {
        url: "https://cdn.discordapp.com/attachments/1/2/clip.mp4?ex=1",
        isGif: false,
        isImage: false,
      },
    ]);
  });
});

describe("Sprint 6 & 7: Export GIF Size Flags (-s, -m, -l, -full), -square Flag & Video Byte Hardening", () => {
  test("defines exact size presets (160, 256, 320, null) and 6 MB video output cap", () => {
    expect(GIF_SIZE_PRESETS).toEqual({ s: 160, m: 256, l: 320, full: null });
    expect(MAX_VIDEO_GIF_BYTES).toBe(6 * 1024 * 1024);
  });

  test("parseGifCommand extracts -s/-m/-l/-full and -square flags anywhere on the line, strips them from name, and preserves hyphenated names", () => {
    expect(parseGifCommand("<@777> kucing imut -l")).toEqual({
      name: "kucing_imut",
      size: "l",
      maxWidth: 320,
      hasExplicitSize: true,
      square: false,
    });
    expect(parseGifCommand("<@&999001> -m kucing imut")).toEqual({
      name: "kucing_imut",
      size: "m",
      maxWidth: 256,
      hasExplicitSize: true,
      square: false,
    });
    expect(parseGifCommand("<@777> kucing -FULL imut")).toEqual({
      name: "kucing_imut",
      size: "full",
      maxWidth: null,
      hasExplicitSize: true,
      square: false,
    });
    expect(parseGifCommand("<@777> -s https://x.com/u/status/1")).toEqual({
      name: null,
      size: "s",
      maxWidth: 160,
      hasExplicitSize: true,
      square: false,
    });
    expect(parseGifCommand("<@777> -full")).toEqual({
      name: null,
      size: "full",
      maxWidth: null,
      hasExplicitSize: true,
      square: false,
    });
    // Default when no flag is supplied -> 160px (-s), square: false
    expect(parseGifCommand("<@777> kucing imut")).toEqual({
      name: "kucing_imut",
      size: "s",
      maxWidth: 160,
      hasExplicitSize: false,
      square: false,
    });
    // Multiple flags -> last size flag wins, all flags stripped from name
    expect(parseGifCommand("<@777> -s -m -l kucing")).toEqual({
      name: "kucing",
      size: "l",
      maxWidth: 320,
      hasExplicitSize: true,
      square: false,
    });
    // Hyphenated names & non-flag tokens (including *-square / square-*) stay untouched
    expect(parseGifCommand("<@777> anti-full kucing-l anti-square square-enix")).toEqual({
      name: "anti-full_kucing-l_anti-square_square-enix",
      size: "s",
      maxWidth: 160,
      hasExplicitSize: false,
      square: false,
    });
    expect(parseGifCommand('<@777> "kucing imut" -m')).toEqual({
      name: "kucing_imut",
      size: "m",
      maxWidth: 256,
      hasExplicitSize: true,
      square: false,
    });

    // Sprint 7: -square standalone & combined with -s / -m / -l / -full and custom names
    expect(parseGifCommand("<@777> -square")).toEqual({
      name: null,
      size: "s",
      maxWidth: 160,
      hasExplicitSize: false,
      square: true,
    });
    expect(parseGifCommand("<@777> -s -square")).toEqual({
      name: null,
      size: "s",
      maxWidth: 160,
      hasExplicitSize: true,
      square: true,
    });
    expect(parseGifCommand("<@&999001> kucing lebar -SQUARE -m")).toEqual({
      name: "kucing_lebar",
      size: "m",
      maxWidth: 256,
      hasExplicitSize: true,
      square: true,
    });
    expect(parseGifCommand('<@777> -full "kucing gepeng" -square')).toEqual({
      name: "kucing_gepeng",
      size: "full",
      maxWidth: null,
      hasExplicitSize: true,
      square: true,
    });

    // extractGifName stays consistent with flag stripping
    expect(extractGifName("<@777> kucing imut -l")).toBe("kucing_imut");
    expect(extractGifName("<@777> kucing imut -s -square")).toBe("kucing_imut");
    expect(extractGifName("<@777> -full")).toBeNull();
    expect(extractGifName("<@777> -s -square")).toBeNull();
  });
});

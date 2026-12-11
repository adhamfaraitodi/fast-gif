export const TWITTER_HOST_REGEX =
  /(?:^|\.)(?:x|fixupx|cunnyx|fixvx)\.com$/i;

const TWITTER_URL_REGEX =
  /https?:\/\/(?:[a-z0-9-]+\.)?(?:x|fixupx|cunnyx|fixvx)\.com\/[^\s<>)"'|]+/gi;

const SUPPORTED_URL_REGEX =
  /https?:\/\/(?:(?:[a-z0-9-]+\.)?(?:x|fixupx|cunnyx|fixvx)\.com\/|gif\.fxtwitter\.com\/tweet_video\/|(?:(?:www|vm|vt|m)\.)?tiktok\.com\/|(?:www\.|m\.)?instagram\.com\/(?:(?:share\/)?(?:reels?|p)\/|[A-Za-z0-9._]+\/(?:reels?|p)\/)|(?:(?:www|m|web)\.)?facebook\.com\/(?:share\/|reels?\/|watch(?:\/|\?)|photo(?:\.php|\/|\?)|[A-Za-z0-9._-]+\/(?:videos|posts)\/)|fb\.watch\/)[^\s<>)"'|]+/gi;

// gif.fxtwitter.com (FxTwitter's GIF mixer) is often down (HTTP 530), but its path holds the X tweet_video ID.
const FX_GIF_URL_REGEX =
  /^https?:\/\/gif\.fxtwitter\.com\/tweet_video\/([A-Za-z0-9_-]+)\.(?:webp|gif|mp4)(?:$|[?#])/i;

const ANY_HTTP_URL_REGEX = /https?:\/\/[^\s<>)"'|]+/gi;
const TWITTER_STATUS_PATH_REGEX = /\/status(?:es)?\/(\d+)/i;
const GIF_COMMAND_FLAG_REGEX = /(?:^|\s)-(s|m|l|full|square)(?=\s|$)/gi;

export const MAX_INPUT_DURATION_SECONDS = 25;
export const MAX_UPLOAD_DURATION_SECONDS = 20;
export const MAX_UPLOAD_ATTACHMENTS = 4;
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024; // 4 MB per user-uploaded asset
export const MAX_GIF_DURATION_SECONDS = 8;
export const MAX_GIF_WIDTH = 160;
export const GIF_SIZE_PRESETS = {
  s: 160,
  m: 256,
  l: 320,
  full: null,
} as const;
export type GifSizePreset = keyof typeof GIF_SIZE_PRESETS;
export type GifMaxWidth = number | null;
export const MAX_GIF_BYTES = 10 * 1024 * 1024; // 10 MB Discord attachment limit
export const MAX_VIDEO_GIF_BYTES = 6 * 1024 * 1024; // 6 MB video GIF output hardening
export const MAX_GIF_DIMENSION = 8192; // Discord Media Proxy (Lilliput) safe dimension ceiling
export const MAX_GIF_NAME_LENGTH = 64;
export const MAX_FILES_PER_REPLY = 10;
export const TIKTOK_TIMEOUT_MS = 20_000;

// Railway RAM guard: max 2 ffmpeg/ffprobe processes x 1 decoder thread keeps RSS minimal.
export const FFMPEG_CONCURRENCY = 2;
export const FFMPEG_THREADS = "1";
export const FFMPEG_TIMEOUT_MS = 60_000; // kill hung ffmpeg so it can't hold a slot forever
export const FFPROBE_TIMEOUT_MS = 20_000; // kill hung ffprobe on stalled CDN streams

export const USER_AGENT =
  "fast-gif-discord-bot/1.0 (+https://github.com/adhamfaraitodi/fast-gif)";
export const DISCORD_CRAWLER_UA =
  "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)";
export const FB_CRAWLER_UA =
  "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)";

export interface ParsedGifCommand {
  name: string | null;
  size: GifSizePreset;
  maxWidth: GifMaxWidth;
  hasExplicitSize: boolean;
  square: boolean;
}

export interface TwitterMedia {
  url: string;
  duration?: number;
  isGif: boolean;
  isImage: boolean;
  gifUrl?: string;
}

export interface UploadedAttachment {
  url: string;
  contentType?: string | null;
  name?: string | null;
  size?: number;
  duration?: number | null;
}

export interface UploadedSticker {
  url: string;
  format: number; // 1 = PNG, 2 = APNG, 3 = Lottie, 4 = GIF
}

export interface EmbedAssetLike {
  url?: string | null;
  proxyURL?: string | null;
  width?: number | null;
  height?: number | null;
}

export interface EmbedLike {
  url?: string | null;
  data?: { type?: string | null } | null;
  image?: EmbedAssetLike | null;
  thumbnail?: EmbedAssetLike | null;
  video?: EmbedAssetLike | null;
}

export interface MediaEndpoints {
  fxBaseUrl?: string;
  vxBaseUrl?: string;
  gifBaseUrl?: string;
}

export interface InstagramEndpoints {
  primaryBaseUrl?: string;
  fallbackBaseUrl?: string;
  directReelBaseUrl?: string;
}

export type DirectGifResult =
  | { status: "ok"; path: string }
  | { status: "too_large" }
  | { status: "unavailable" };

export function isHttpUrl(value: unknown): value is string {
  return (
    typeof value === "string" &&
    (value.startsWith("https://") || value.startsWith("http://"))
  );
}

function extractUrlsByRegex(text: string, regex: RegExp): string[] {
  if (!text.includes("://")) return [];
  const matches = text.match(regex);
  if (!matches) return [];
  const cleaned = matches.map((url) => url.replace(/[.,!?;:)\]]+$/, ""));
  return [...new Set(cleaned)];
}

export function extractTwitterUrls(text: string): string[] {
  return extractUrlsByRegex(text, TWITTER_URL_REGEX);
}

export function extractSupportedUrls(text: string): string[] {
  return extractUrlsByRegex(text, SUPPORTED_URL_REGEX);
}

export function extractTwitterStatusId(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (!TWITTER_HOST_REGEX.test(parsed.hostname)) return null;
    return parsed.pathname.match(TWITTER_STATUS_PATH_REGEX)?.[1] ?? null;
  } catch {
    return null;
  }
}

/** Rewrites gif.fxtwitter.com/tweet_video/{id}.(webp|gif|mp4) to X's own CDN MP4 (animated GIF source). */
export function resolveFxGifUrl(rawUrl: string): TwitterMedia[] {
  const id = rawUrl.match(FX_GIF_URL_REGEX)?.[1];
  return id
    ? [{ url: `https://video.twimg.com/tweet_video/${id}.mp4`, isGif: true, isImage: false }]
    : [];
}

export function sanitizeGifName(raw: string): string | null {
  const unwrapped = raw
    .trim()
    .replace(/^(?:"(.*)"|'(.*)')$/, "$1$2")
    .trim()
    .replace(/\.gif$/i, "");
  const slug = unwrapped
    .replace(/\s+/g, "_")
    .replace(/[^\p{L}\p{N}_-]+/gu, "_")
    .replace(/_+/g, "_")
    .replace(/^[_-]+|[_-]+$/g, "")
    .slice(0, MAX_GIF_NAME_LENGTH)
    .replace(/^[_-]+|[_-]+$/g, "");
  return slug.length > 0 ? slug : null;
}

export function parseGifCommand(content: string): ParsedGifCommand {
  const cleaned = content
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/<(?:@!?|@&|#)\d+>/g, " ")
    .replace(/\|\|/g, " ");
  const firstLine = cleaned.trim().split(/\r?\n/)[0] ?? "";

  let size: GifSizePreset = "s";
  let hasExplicitSize = false;
  let square = false;
  const withoutFlags = firstLine.replace(
    GIF_COMMAND_FLAG_REGEX,
    (_match, rawFlag: string) => {
      const flag = rawFlag.toLowerCase();
      if (flag === "square") {
        square = true;
      } else {
        size = flag as GifSizePreset;
        hasExplicitSize = true;
      }
      return " ";
    }
  );

  return {
    name: withoutFlags.trim() ? sanitizeGifName(withoutFlags) : null,
    size,
    maxWidth: GIF_SIZE_PRESETS[size],
    hasExplicitSize,
    square,
  };
}

export function extractGifName(content: string): string | null {
  return parseGifCommand(content).name;
}

export function isValidDuration(
  durationSeconds: number,
  maxSeconds = MAX_INPUT_DURATION_SECONDS
): boolean {
  return (
    Number.isFinite(durationSeconds) &&
    durationSeconds > 0 &&
    durationSeconds <= maxSeconds
  );
}

const RASTER_IMAGE_MIMES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/bmp",
]);

function isValidAttachmentSize(size: number | undefined, maxBytes: number): boolean {
  return (
    size === undefined ||
    (Number.isFinite(size) && size > 0 && size <= maxBytes)
  );
}

export function extractUploadedMedia(
  attachments: Iterable<UploadedAttachment>,
  maxItems = MAX_UPLOAD_ATTACHMENTS,
  maxBytes = MAX_UPLOAD_BYTES
): TwitterMedia[] {
  const results: TwitterMedia[] = [];

  for (const att of attachments) {
    if (results.length >= maxItems) break;
    if (!isHttpUrl(att.url) || !isValidAttachmentSize(att.size, maxBytes)) {
      continue;
    }

    const mime = att.contentType?.toLowerCase().split(";")[0]?.trim() ?? "";
    const noSpecificMime = mime === "" || mime === "application/octet-stream";
    const nameOrUrl = att.name ?? att.url;

    if (
      mime === "image/gif" ||
      mime === "image/webp" ||
      (noSpecificMime && /\.(?:gif|webp)(?:$|[?#])/i.test(nameOrUrl))
    ) {
      // GIF + WebP (static or animated) -> resizeGif (keeps frames & alpha).
      // Omit gifUrl so they are never passed through un-resized.
      results.push({ url: att.url, isGif: true, isImage: false });
    } else if (
      RASTER_IMAGE_MIMES.has(mime) ||
      (noSpecificMime && /\.(?:jpe?g|png|bmp)(?:$|[?#])/i.test(nameOrUrl))
    ) {
      results.push({ url: att.url, isGif: false, isImage: true });
    } else if (
      mime.startsWith("video/") ||
      (noSpecificMime &&
        /\.(?:mp4|mov|webm|mkv|avi|m4v)(?:$|[?#])/i.test(nameOrUrl))
    ) {
      const duration =
        typeof att.duration === "number" && att.duration > 0
          ? att.duration
          : undefined;
      results.push({
        url: att.url,
        ...(duration !== undefined ? { duration } : {}),
        isGif: false,
        isImage: false,
      });
    }
  }

  return results;
}

export function extractBotGifMedia(
  attachments: Iterable<UploadedAttachment>,
  maxItems = MAX_FILES_PER_REPLY,
  maxBytes = MAX_GIF_BYTES
): TwitterMedia[] {
  const results: TwitterMedia[] = [];

  for (const att of attachments) {
    if (results.length >= maxItems) break;
    if (!isHttpUrl(att.url) || !isValidAttachmentSize(att.size, maxBytes)) {
      continue;
    }

    const mime = att.contentType?.toLowerCase().split(";")[0]?.trim() ?? "";
    const noSpecificMime = mime === "" || mime === "application/octet-stream";
    const nameOrUrl = att.name ?? att.url;

    if (
      mime === "image/gif" ||
      (noSpecificMime && /\.gif(?:$|[?#])/i.test(nameOrUrl))
    ) {
      // Bot's own GIFs are already exported; set gifUrl so bot streams directly without FFmpeg.
      results.push({
        url: att.url,
        gifUrl: att.url,
        isGif: true,
        isImage: false,
      });
    }
  }

  return results;
}

export function extractStickerMedia(
  stickers: Iterable<UploadedSticker>,
  maxItems = MAX_UPLOAD_ATTACHMENTS
): TwitterMedia[] {
  const results: TwitterMedia[] = [];

  for (const sticker of stickers) {
    if (results.length >= maxItems) break;
    if (!isHttpUrl(sticker.url)) continue;

    if (sticker.format === 1) {
      // StickerFormatType.PNG (static PNG)
      results.push({ url: sticker.url, isGif: false, isImage: true });
    } else if (sticker.format === 2 || sticker.format === 4) {
      // StickerFormatType.APNG or StickerFormatType.GIF -> animated GIF via resizeGif
      results.push({ url: sticker.url, isGif: true, isImage: false });
    }
  }

  return results;
}

function classifyDirectMediaUrl(
  rawUrl: string,
  width?: number | null,
  defaultToImage = false
): TwitterMedia | null {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname.toLowerCase();
    const formatParam = parsed.searchParams.get("format")?.toLowerCase();

    if (formatParam === "webp" || pathname.endsWith(".webp")) {
      return { url: rawUrl, isGif: true, isImage: false };
    }

    if (pathname.endsWith(".gif")) {
      const isCompactCdnGif =
        host === "cdn.discordapp.com" &&
        ((typeof width === "number" && width > 0 && width <= MAX_GIF_WIDTH) ||
          /\/fast-gif-[^/]+\.gif$/i.test(pathname));
      return isCompactCdnGif
        ? { url: rawUrl, gifUrl: rawUrl, isGif: true, isImage: false }
        : { url: rawUrl, isGif: true, isImage: false };
    }

    if (/\.(?:mp4|mov|webm|mkv|avi|m4v)$/.test(pathname)) {
      return { url: rawUrl, isGif: false, isImage: false };
    }

    if (/\.(?:jpe?g|png|bmp)$/.test(pathname) || defaultToImage) {
      return { url: rawUrl, isGif: false, isImage: true };
    }
  } catch {
    return null;
  }
  return null;
}

export function extractEmbeddedMedia(
  embeds: Iterable<EmbedLike>,
  content = "",
  maxItems = MAX_UPLOAD_ATTACHMENTS
): TwitterMedia[] {
  const results: TwitterMedia[] = [];
  const seen = new Set<string>();

  const pushUnique = (item: TwitterMedia | null): void => {
    if (!item || seen.has(item.url) || results.length >= maxItems) return;
    seen.add(item.url);
    results.push(item);
  };

  for (const embed of embeds) {
    if (results.length >= maxItems) break;
    if (isHttpUrl(embed.url) && extractSupportedUrls(embed.url).length > 0) {
      continue;
    }

    const videoUrl = isHttpUrl(embed.video?.url)
      ? embed.video.url
      : isHttpUrl(embed.video?.proxyURL)
        ? embed.video.proxyURL
        : null;
    if (videoUrl) {
      const embedType = embed.data?.type?.toLowerCase();
      const isDirectVideo =
        embedType === "gifv" ||
        isHttpUrl(embed.video?.proxyURL) ||
        /\.(?:mp4|mov|webm|m4v|gif)(?:$|[?#])/i.test(videoUrl);
      if (isDirectVideo) {
        pushUnique(
          classifyDirectMediaUrl(videoUrl, embed.video?.width) ?? {
            url: videoUrl,
            isGif: false,
            isImage: false,
          }
        );
        continue;
      }
    }

    const asset = embed.image ?? embed.thumbnail;
    const assetUrl = isHttpUrl(asset?.url)
      ? asset.url
      : isHttpUrl(asset?.proxyURL)
        ? asset.proxyURL
        : null;
    if (assetUrl) {
      pushUnique(classifyDirectMediaUrl(assetUrl, asset?.width, true));
    }
  }

  if (results.length === 0 && content.includes("://")) {
    for (const url of extractUrlsByRegex(content, ANY_HTTP_URL_REGEX)) {
      if (results.length >= maxItems) break;
      if (extractSupportedUrls(url).length > 0) continue;
      pushUnique(classifyDirectMediaUrl(url));
    }
  }

  return results;
}

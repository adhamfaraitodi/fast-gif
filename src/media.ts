export const TWITTER_HOST_REGEX =
  /(?:^|\.)(?:x|twitter|fxtwitter|vxtwitter|fixupx|fixvx)\.com$/i;

const TWITTER_URL_REGEX =
  /https?:\/\/(?:[a-z0-9-]+\.)?(?:x|twitter|fxtwitter|vxtwitter|fixupx|fixvx)\.com\/[^\s<>)"'|]+/gi;

const SUPPORTED_URL_REGEX =
  /https?:\/\/(?:(?:[a-z0-9-]+\.)?(?:x|twitter|fxtwitter|vxtwitter|fixupx|fixvx)\.com\/|(?:(?:www|vm|vt|m)\.)?tiktok\.com\/|(?:www\.|m\.)?instagram\.com\/(?:(?:share\/)?(?:reels?|p)\/|[A-Za-z0-9._]+\/(?:reels?|p)\/)|(?:(?:www|m|web)\.)?facebook\.com\/(?:share\/|reels?\/|watch(?:\/|\?)|photo(?:\.php|\/|\?)|[A-Za-z0-9._-]+\/(?:videos|posts)\/)|fb\.watch\/)[^\s<>)"'|]+/gi;

const TWITTER_STATUS_PATH_REGEX = /\/status(?:es)?\/(\d+)/i;

export const MAX_INPUT_DURATION_SECONDS = 25;
export const MAX_UPLOAD_DURATION_SECONDS = 20;
export const MAX_UPLOAD_ATTACHMENTS = 4;
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024; // 4 MB per user-uploaded asset
export const MAX_GIF_DURATION_SECONDS = 8;
export const MAX_GIF_WIDTH = 160;
export const MAX_GIF_BYTES = 10 * 1024 * 1024; // 10 MB Discord attachment limit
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

export function extractUploadedMedia(
  attachments: Iterable<UploadedAttachment>,
  maxItems = MAX_UPLOAD_ATTACHMENTS,
  maxBytes = MAX_UPLOAD_BYTES
): TwitterMedia[] {
  const results: TwitterMedia[] = [];

  for (const att of attachments) {
    if (results.length >= maxItems) break;
    if (!isHttpUrl(att.url)) continue;
    if (
      typeof att.size === "number" &&
      (!Number.isFinite(att.size) || att.size <= 0 || att.size > maxBytes)
    ) {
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
      // GIF + WebP (static or animated) -> resizeGif (160px, keeps frames & alpha).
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

import {
  type MediaEndpoints,
  type TwitterMedia,
  USER_AGENT,
  isHttpUrl,
} from "../media";

const STATUS_ID_REGEX = /\/status(?:es)?\/(\d+)/i;
const TWEET_VIDEO_ID_REGEX = /\/tweet_video\/([^/?#]+)\.mp4/i;

interface FxMediaItem {
  type?: string;
  url?: string;
  duration?: number;
}

interface FxMedia {
  videos?: FxMediaItem[];
  photos?: FxMediaItem[];
  all?: FxMediaItem[];
}

interface FxResponse {
  code?: number;
  tweet?: {
    media?: FxMedia;
    quote?: { media?: FxMedia };
  };
}

interface VxMediaItem {
  type?: string;
  url?: string;
  duration_millis?: number;
}

interface VxResponse {
  media_extended?: VxMediaItem[];
  qrt?: { media_extended?: VxMediaItem[] };
}

function isImageType(type: string | undefined): boolean {
  return type === "photo" || type === "image";
}

function isSupportedTwitterType(type: string | undefined): boolean {
  return (
    type === "video" ||
    type === "gif" ||
    type === "animated_gif" ||
    isImageType(type)
  );
}

function isGifAsset(type: string | undefined, url: string): boolean {
  return (
    type === "gif" ||
    type === "animated_gif" ||
    /\/tweet_video\//i.test(url) ||
    /\.gif(?:$|[?#])/i.test(url)
  );
}

function resolveDirectGifUrl(url: string, gifBase: string): string | undefined {
  if (/\.gif(?:$|[?#])/i.test(url)) return url;
  const tweetVideoId = url.match(TWEET_VIDEO_ID_REGEX)?.[1];
  return tweetVideoId ? `${gifBase}/tweet_video/${tweetVideoId}.gif` : undefined;
}

function collectTwitterEntries<T extends { type?: string; url?: string }>(
  entries: T[],
  getDurationSeconds: (entry: T) => number | undefined,
  gifBase: string
): TwitterMedia[] {
  const seen = new Set<string>();
  const results: TwitterMedia[] = [];

  for (const entry of entries) {
    if (!isSupportedTwitterType(entry.type) || !isHttpUrl(entry.url)) continue;
    if (seen.has(entry.url)) continue;
    seen.add(entry.url);

    const isImage = isImageType(entry.type);
    const isGif = !isImage && isGifAsset(entry.type, entry.url);
    const rawDuration = !isImage ? getDurationSeconds(entry) : undefined;
    results.push({
      url: entry.url,
      duration:
        typeof rawDuration === "number" && rawDuration > 0
          ? rawDuration
          : undefined,
      isGif,
      isImage,
      gifUrl: isGif ? resolveDirectGifUrl(entry.url, gifBase) : undefined,
    });
  }

  return results;
}

function pickFxMediaList(
  media: FxMedia | undefined,
  gifBase: string
): TwitterMedia[] {
  if (!media) return [];
  // Prefer media.all first so mixed video+photo+GIF posts preserve original order
  const candidates = [
    ...(media.all ?? []),
    ...(media.videos ?? []),
    ...(media.photos ?? []),
  ];
  return collectTwitterEntries(candidates, (e) => e.duration, gifBase);
}

function pickVxMediaList(
  items: VxMediaItem[] | undefined,
  gifBase: string
): TwitterMedia[] {
  if (!items) return [];
  return collectTwitterEntries(
    items,
    (e) =>
      typeof e.duration_millis === "number" && e.duration_millis > 0
        ? e.duration_millis / 1000
        : undefined,
    gifBase
  );
}

export async function fetchTwitterMedia(
  tweetUrl: string,
  endpoints: MediaEndpoints = {}
): Promise<TwitterMedia[]> {
  const statusId = tweetUrl.match(STATUS_ID_REGEX)?.[1];
  if (!statusId) return [];

  const fxBase = (
    endpoints.fxBaseUrl ??
    process.env.FXTWITTER_API_URL ??
    "https://api.fxtwitter.com"
  ).replace(/\/$/, "");
  const vxBase = (
    endpoints.vxBaseUrl ??
    process.env.VXTWITTER_API_URL ??
    "https://api.vxtwitter.com"
  ).replace(/\/$/, "");
  const gifBase = (
    endpoints.gifBaseUrl ??
    process.env.FXTWITTER_GIF_URL ??
    "https://gif.fxtwitter.com"
  ).replace(/\/$/, "");

  const headers = { Accept: "application/json", "User-Agent": USER_AGENT };

  // Primary: FxTwitter API
  try {
    const fxRes = await fetch(`${fxBase}/i/status/${statusId}`, {
      headers,
      signal: AbortSignal.timeout(10_000),
    });
    if (fxRes.ok) {
      const data = (await fxRes.json()) as FxResponse;
      const main = pickFxMediaList(data.tweet?.media, gifBase);
      if (main.length > 0) return main;

      const quoted = pickFxMediaList(data.tweet?.quote?.media, gifBase);
      if (quoted.length > 0) return quoted;

      if (data.code === 200 && data.tweet) return [];
    }
  } catch {
    // Fall through to VxTwitter backup
  }

  // Fallback: VxTwitter API
  try {
    const vxRes = await fetch(`${vxBase}/i/status/${statusId}`, {
      headers,
      signal: AbortSignal.timeout(10_000),
    });
    if (vxRes.ok) {
      const data = (await vxRes.json()) as VxResponse;
      const main = pickVxMediaList(data.media_extended, gifBase);
      return main.length > 0
        ? main
        : pickVxMediaList(data.qrt?.media_extended, gifBase);
    }
  } catch {
    return [];
  }

  return [];
}

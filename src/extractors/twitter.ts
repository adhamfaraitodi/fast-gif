import {
  type MediaEndpoints,
  type TwitterMedia,
  USER_AGENT,
  extractTwitterStatusId,
  isHttpUrl,
} from "../media";

const STATUS_ID_REGEX = /\/status(?:es)?\/(\d+)/i;
const TWEET_VIDEO_ID_REGEX = /\/tweet_video\/([^/?#]+)\.mp4/i;
const TWEET_VIDEO_THUMB_ID_REGEX = /\/tweet_video_thumb\/([^/?#.]+)/i;

interface FxMediaFormat {
  url?: string;
  container?: string;
  content_type?: string;
}

interface FxMediaItem {
  type?: string;
  url?: string;
  transcode_url?: string | null;
  duration?: number;
  formats?: FxMediaFormat[];
  variants?: FxMediaFormat[];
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
  qrt?: { media_extended?: VxMediaItem[] } | null;
  qrtURL?: string | null;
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

function resolveEntryUrl(entry: {
  type?: string;
  url?: string;
  formats?: FxMediaFormat[];
  variants?: FxMediaFormat[];
}): string | undefined {
  if (isHttpUrl(entry.url)) {
    if (entry.type === "gif" || entry.type === "animated_gif") {
      const thumbId = entry.url.match(TWEET_VIDEO_THUMB_ID_REGEX)?.[1];
      if (thumbId) return `https://video.twimg.com/tweet_video/${thumbId}.mp4`;
    }
    return entry.url;
  }

  for (const f of [...(entry.formats ?? []), ...(entry.variants ?? [])]) {
    if (
      isHttpUrl(f.url) &&
      (f.container === "mp4" ||
        f.content_type === "video/mp4" ||
        /\.mp4(?:$|[?#])/i.test(f.url))
    ) {
      return f.url;
    }
  }
  return undefined;
}

function collectTwitterEntries<
  T extends {
    type?: string;
    url?: string;
    transcode_url?: string | null;
    formats?: FxMediaFormat[];
    variants?: FxMediaFormat[];
  },
>(
  entries: T[],
  getDurationSeconds: (entry: T) => number | undefined,
  gifBase: string
): TwitterMedia[] {
  const seen = new Set<string>();
  const results: TwitterMedia[] = [];

  for (const entry of entries) {
    if (!isSupportedTwitterType(entry.type)) continue;
    const resolvedUrl = resolveEntryUrl(entry);
    if (!resolvedUrl || seen.has(resolvedUrl)) continue;
    seen.add(resolvedUrl);

    const isImage = isImageType(entry.type);
    const isGif = !isImage && isGifAsset(entry.type, resolvedUrl);
    const rawDuration = !isImage ? getDurationSeconds(entry) : undefined;
    const gifUrl = isGif
      ? isHttpUrl(entry.transcode_url)
        ? entry.transcode_url
        : resolveDirectGifUrl(resolvedUrl, gifBase)
      : undefined;

    results.push({
      url: resolvedUrl,
      duration:
        typeof rawDuration === "number" && rawDuration > 0
          ? rawDuration
          : undefined,
      isGif,
      isImage,
      gifUrl,
    });
  }

  return results;
}

function mergeUniqueMedia(
  primary: TwitterMedia[],
  secondary: TwitterMedia[]
): TwitterMedia[] {
  if (secondary.length === 0) return primary;
  if (primary.length === 0) return secondary;
  const seen = new Set(primary.map((item) => item.url));
  return [...primary, ...secondary.filter((item) => !seen.has(item.url))];
}

function pickFxMediaList(
  media: FxMedia | undefined,
  gifBase: string
): TwitterMedia[] {
  if (!media) return [];
  // Prefer media.all first so mixed video+photo+GIF posts preserve original order
  const candidates: FxMediaItem[] = [
    ...(media.all ?? []),
    ...(media.videos ?? []).map((v) => ({ ...v, type: v.type ?? "video" })),
    ...(media.photos ?? []).map((p) => ({ ...p, type: p.type ?? "photo" })),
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
  const statusId =
    extractTwitterStatusId(tweetUrl) ?? tweetUrl.match(STATUS_ID_REGEX)?.[1];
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

  // Primary: FxTwitter API (combines main tweet + quoted tweet media)
  try {
    const fxRes = await fetch(`${fxBase}/i/status/${statusId}`, {
      headers,
      signal: AbortSignal.timeout(10_000),
    });
    if (fxRes.ok) {
      const data = (await fxRes.json()) as FxResponse;
      const main = pickFxMediaList(data.tweet?.media, gifBase);
      const quoted = pickFxMediaList(data.tweet?.quote?.media, gifBase);
      const combined = mergeUniqueMedia(main, quoted);
      if (combined.length > 0) return combined;

      if (data.code === 200 && data.tweet) return [];
    }
  } catch {
    // Fall through to VxTwitter backup
  }

  // Fallback: VxTwitter API (combines main tweet + inline qrt or qrtURL media)
  try {
    const vxRes = await fetch(`${vxBase}/i/status/${statusId}`, {
      headers,
      signal: AbortSignal.timeout(10_000),
    });
    if (vxRes.ok) {
      const data = (await vxRes.json()) as VxResponse;
      const main = pickVxMediaList(data.media_extended, gifBase);
      let quoted = pickVxMediaList(data.qrt?.media_extended, gifBase);

      if (quoted.length === 0 && typeof data.qrtURL === "string") {
        const qrtId =
          extractTwitterStatusId(data.qrtURL) ??
          data.qrtURL.match(STATUS_ID_REGEX)?.[1];
        if (qrtId && qrtId !== statusId) {
          const qrtRes = await fetch(`${vxBase}/i/status/${qrtId}`, {
            headers,
            signal: AbortSignal.timeout(10_000),
          });
          if (qrtRes.ok) {
            const qrtData = (await qrtRes.json()) as VxResponse;
            quoted = pickVxMediaList(qrtData.media_extended, gifBase);
          }
        }
      }

      return mergeUniqueMedia(main, quoted);
    }
  } catch {
    return [];
  }

  return [];
}

import { unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const TWITTER_URL_REGEX =
  /https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/[^\s<>)"'|]+/gi;
const SUPPORTED_URL_REGEX =
  /https?:\/\/(?:(?:www\.|mobile\.)?(?:x|twitter)\.com|(?:(?:www|vm|vt|m)\.)?tiktok\.com)\/[^\s<>)"'|]+/gi;
const STATUS_ID_REGEX = /\/status(?:es)?\/(\d+)/i;
const TWEET_VIDEO_ID_REGEX = /\/tweet_video\/([^/?#]+)\.mp4/i;

export const MAX_INPUT_DURATION_SECONDS = 25;
export const MAX_UPLOAD_DURATION_SECONDS = 20;
export const MAX_UPLOAD_ATTACHMENTS = 4;
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024; // 4 MB per user-uploaded asset
const MAX_GIF_DURATION_SECONDS = 8;
const MAX_GIF_WIDTH = 160;
export const MAX_GIF_BYTES = 10 * 1024 * 1024; // 10 MB Discord attachment limit
const TIKTOK_TIMEOUT_MS = 20_000;
// Railway RAM guard: each ffmpeg ~50 MB with 2 decoder threads (vs ~93 MB default).
export const FFMPEG_CONCURRENCY = 2;
const FFMPEG_THREADS = "2";
const FFMPEG_TIMEOUT_MS = 60_000; // kill hung ffmpeg so it can't hold a slot forever
const USER_AGENT =
  "fast-gif-discord-bot/1.0 (+https://github.com/adhamfaraitodi/fast-gif)";

function extractUrlsByRegex(text: string, regex: RegExp): string[] {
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

export type DirectGifResult =
  | { status: "ok"; path: string }
  | { status: "too_large" }
  | { status: "unavailable" };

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
    quote?: {
      media?: FxMedia;
    };
  };
}

interface VxMediaItem {
  type?: string;
  url?: string;
  duration_millis?: number;
}

interface VxResponse {
  media_extended?: VxMediaItem[];
  qrt?: {
    media_extended?: VxMediaItem[];
  };
}

interface TikWmResponse {
  code?: number;
  msg?: string;
  data?: {
    play?: string;
    duration?: number;
    images?: string[];
  };
}

function isHttpUrl(value: unknown): value is string {
  return (
    typeof value === "string" &&
    (value.startsWith("https://") || value.startsWith("http://"))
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
      results.push({
        url: att.url,
        isGif: true,
        isImage: false,
      });
    } else if (
      RASTER_IMAGE_MIMES.has(mime) ||
      (noSpecificMime && /\.(?:jpe?g|png|bmp)(?:$|[?#])/i.test(nameOrUrl))
    ) {
      results.push({
        url: att.url,
        isGif: false,
        isImage: true,
      });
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
  const seen = new Set<string>();
  const results: TwitterMedia[] = [];

  for (const entry of candidates) {
    if (!isSupportedTwitterType(entry.type) || !isHttpUrl(entry.url)) continue;
    if (seen.has(entry.url)) continue;
    seen.add(entry.url);

    const isImage = isImageType(entry.type);
    const isGif = !isImage && isGifAsset(entry.type, entry.url);
    results.push({
      url: entry.url,
      duration:
        !isImage && typeof entry.duration === "number" && entry.duration > 0
          ? entry.duration
          : undefined,
      isGif,
      isImage,
      gifUrl: isGif ? resolveDirectGifUrl(entry.url, gifBase) : undefined,
    });
  }

  return results;
}

function pickVxMediaList(
  items: VxMediaItem[] | undefined,
  gifBase: string
): TwitterMedia[] {
  if (!items) return [];
  const seen = new Set<string>();
  const results: TwitterMedia[] = [];

  for (const entry of items) {
    if (!isSupportedTwitterType(entry.type) || !isHttpUrl(entry.url)) continue;
    if (seen.has(entry.url)) continue;
    seen.add(entry.url);

    const isImage = isImageType(entry.type);
    const isGif = !isImage && isGifAsset(entry.type, entry.url);
    results.push({
      url: entry.url,
      duration:
        !isImage &&
        typeof entry.duration_millis === "number" &&
        entry.duration_millis > 0
          ? entry.duration_millis / 1000
          : undefined,
      isGif,
      isImage,
      gifUrl: isGif ? resolveDirectGifUrl(entry.url, gifBase) : undefined,
    });
  }

  return results;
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

  const headers = {
    Accept: "application/json",
    "User-Agent": USER_AGENT,
  };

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

      if (data.code === 200 && data.tweet) {
        return [];
      }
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

export async function fetchTikTokMedia(
  tiktokUrl: string,
  apiBaseUrl = process.env.TIKWM_API_URL ?? "https://www.tikwm.com/api/",
  retryDelayMs = 1_200
): Promise<TwitterMedia[]> {
  const sep = apiBaseUrl.includes("?") ? "&" : "?";
  const endpoint = `${apiBaseUrl}${sep}url=${encodeURIComponent(tiktokUrl)}`;

  // 20s timeout covers TikWM's ~11s mobile-node fallback on restricted web-embeds,
  // plus 1x retry if TikWM's free 1-req/s rate limit is hit.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(endpoint, {
        headers: { Accept: "application/json", "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(TIKTOK_TIMEOUT_MS),
      });

      if (res.status === 429) {
        if (attempt === 0) {
          await Bun.sleep(retryDelayMs);
          continue;
        }
        return [];
      }
      if (!res.ok) return [];

      const payload = (await res.json()) as TikWmResponse;
      if (payload.code !== 0 || !payload.data) {
        if (
          attempt === 0 &&
          /limit|busy|too many/i.test(payload.msg ?? "")
        ) {
          await Bun.sleep(retryDelayMs);
          continue;
        }
        return [];
      }

      if (Array.isArray(payload.data.images) && payload.data.images.length > 0) {
        return payload.data.images.filter(isHttpUrl).map((url) => ({
          url,
          isGif: false,
          isImage: true,
        }));
      }

      if (isHttpUrl(payload.data.play)) {
        const duration =
          typeof payload.data.duration === "number" && payload.data.duration > 0
            ? payload.data.duration
            : undefined;
        return [
          {
            url: payload.data.play,
            ...(duration !== undefined ? { duration } : {}),
            isGif: false,
            isImage: false,
          },
        ];
      }
      return [];
    } catch {
      return [];
    }
  }

  return [];
}

export async function fetchMediaFromUrl(
  rawUrl: string
): Promise<TwitterMedia[]> {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    if (/(?:^|\.)(?:x|twitter)\.com$/.test(host)) {
      return fetchTwitterMedia(rawUrl);
    }
    if (/(?:^|\.)tiktok\.com$/.test(host)) {
      return fetchTikTokMedia(rawUrl);
    }
  } catch {
    return [];
  }
  return [];
}

export async function downloadDirectGif(
  gifUrl: string,
  maxBytes = MAX_GIF_BYTES,
  outputPath = join(tmpdir(), `fast-gif-${crypto.randomUUID()}.gif`)
): Promise<DirectGifResult> {
  try {
    const res = await fetch(gifUrl, {
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok || !res.body) return { status: "unavailable" };

    const declaredLength = Number(res.headers.get("content-length"));
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      await res.body.cancel();
      return { status: "too_large" };
    }

    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        return { status: "too_large" };
      }
      chunks.push(value);
    }

    if (totalBytes < 6) return { status: "unavailable" };

    const merged = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }

    // Verify GIF87a / GIF89a magic header
    if (
      merged[0] !== 0x47 ||
      merged[1] !== 0x49 ||
      merged[2] !== 0x46 ||
      merged[3] !== 0x38
    ) {
      return { status: "unavailable" };
    }

    await Bun.write(outputPath, merged);
    return { status: "ok", path: outputPath };
  } catch {
    return { status: "unavailable" };
  }
}

export async function getVideoDuration(mediaUrlOrPath: string): Promise<number> {
  const proc = Bun.spawn(
    [
      "ffprobe",
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      mediaUrlOrPath,
    ],
    { stdout: "pipe", stderr: "pipe" }
  );

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  if (exitCode !== 0) {
    throw new Error(`ffprobe failed (${exitCode}): ${stderr.trim()}`);
  }

  const duration = Number.parseFloat(stdout.trim());
  if (!Number.isFinite(duration)) {
    throw new Error(`Invalid duration output from ffprobe: "${stdout.trim()}"`);
  }

  return duration;
}

export async function convertToGif(
  inputUrlOrPath: string,
  outputPath = join(tmpdir(), `fast-gif-${crypto.randomUUID()}.gif`)
): Promise<string> {
  const complexFilter =
    `fps=10,scale=min(${MAX_GIF_WIDTH}\\,iw):-1:flags=lanczos,split[s0][s1];` +
    `[s0]palettegen=stats_mode=diff[p];` +
    `[s1][p]paletteuse=dither=bayer:bayer_scale=5`;

  // -t placed before -i trims input stream read to the first 8 seconds
  return runFfmpeg(
    [
      "-t",
      String(MAX_GIF_DURATION_SECONDS),
      "-i",
      inputUrlOrPath,
      "-filter_complex",
      complexFilter,
      "-loop",
      "0",
    ],
    outputPath,
    "ffmpeg failed"
  );
}

export async function convertImageToGif(
  inputUrlOrPath: string,
  outputPath = join(tmpdir(), `fast-gif-${crypto.randomUUID()}.gif`)
): Promise<string> {
  const complexFilter =
    `scale=min(${MAX_GIF_WIDTH}\\,iw):-1:flags=lanczos,split[s0][s1];` +
    `[s0]palettegen[p];` +
    `[s1][p]paletteuse=dither=bayer:bayer_scale=5`;

  return runFfmpeg(
    ["-i", inputUrlOrPath, "-filter_complex", complexFilter, "-frames:v", "1"],
    outputPath,
    "ffmpeg image convert failed"
  );
}

export async function resizeGif(
  inputUrlOrPath: string,
  outputPath = join(tmpdir(), `fast-gif-${crypto.randomUUID()}.gif`)
): Promise<string> {
  const complexFilter =
    `scale=min(${MAX_GIF_WIDTH}\\,iw):-1:flags=lanczos,split[s0][s1];` +
    `[s0]palettegen[p];` +
    `[s1][p]paletteuse=dither=bayer:bayer_scale=5:alpha_threshold=128`;

  return runFfmpeg(
    ["-i", inputUrlOrPath, "-filter_complex", complexFilter, "-loop", "0"],
    outputPath,
    "ffmpeg gif resize failed"
  );
}

/** Runs at most `max` async tasks at once; the rest wait in FIFO order. */
export function createLimiter(max: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (active >= max) await new Promise<void>((r) => waiting.push(r));
    else active++;
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next(); // hand the slot over directly
      else active--;
    }
  };
}

const ffmpegSlot = createLimiter(FFMPEG_CONCURRENCY);

/** Observability for perf tests: peak concurrent ffmpeg processes & peak RSS (bytes). */
export const ffmpegStats = { active: 0, peakActive: 0, peakRssBytes: 0 };

function runFfmpeg(
  args: string[],
  outputPath: string,
  errorLabel: string
): Promise<string> {
  return ffmpegSlot(async () => {
    ffmpegStats.active++;
    ffmpegStats.peakActive = Math.max(ffmpegStats.peakActive, ffmpegStats.active);
    try {
      const proc = Bun.spawn(
        ["ffmpeg", "-y", "-v", "error", "-threads", FFMPEG_THREADS, ...args, outputPath],
        { stdout: "ignore", stderr: "pipe", timeout: FFMPEG_TIMEOUT_MS }
      );
      const [stderr, exitCode] = await Promise.all([
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      const maxRss = Number(proc.resourceUsage()?.maxRSS ?? 0);
      ffmpegStats.peakRssBytes = Math.max(ffmpegStats.peakRssBytes, maxRss);

      if (exitCode !== 0) {
        await cleanupFile(outputPath);
        throw new Error(`${errorLabel} (${exitCode}): ${stderr.trim()}`);
      }
      return outputPath;
    } finally {
      ffmpegStats.active--;
    }
  });
}

export async function cleanupFile(filePath: string): Promise<void> {
  await unlink(filePath).catch(() => {});
}

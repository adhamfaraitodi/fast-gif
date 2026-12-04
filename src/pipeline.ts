import { unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const TWITTER_URL_REGEX =
  /https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/[^\s<>)"']+/gi;
const STATUS_ID_REGEX = /\/status(?:es)?\/(\d+)/i;

const MAX_DURATION_SECONDS = 7;
const MAX_GIF_WIDTH = 160;
const USER_AGENT =
  "fast-gif-discord-bot/1.0 (+https://github.com/adhamfaraitodi/fast-gif)";

export function extractTwitterUrls(text: string): string[] {
  const matches = text.match(TWITTER_URL_REGEX);
  if (!matches) return [];
  const cleaned = matches.map((url) => url.replace(/[.,!?;:)\]]+$/, ""));
  return [...new Set(cleaned)];
}

export function isValidDuration(durationSeconds: number): boolean {
  return (
    Number.isFinite(durationSeconds) &&
    durationSeconds > 0 &&
    durationSeconds <= MAX_DURATION_SECONDS
  );
}

export interface TwitterMedia {
  url: string;
  duration?: number;
}

export interface MediaEndpoints {
  fxBaseUrl?: string;
  vxBaseUrl?: string;
}

interface FxVideoItem {
  type?: string;
  url?: string;
  duration?: number;
}

interface FxResponse {
  code?: number;
  tweet?: {
    media?: {
      videos?: FxVideoItem[];
      all?: FxVideoItem[];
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
}

function isHttpUrl(value: unknown): value is string {
  return (
    typeof value === "string" &&
    (value.startsWith("https://") || value.startsWith("http://"))
  );
}

export async function fetchTwitterMedia(
  tweetUrl: string,
  endpoints: MediaEndpoints = {}
): Promise<TwitterMedia | null> {
  const statusId = tweetUrl.match(STATUS_ID_REGEX)?.[1];
  if (!statusId) return null;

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

  const headers = {
    Accept: "application/json",
    "User-Agent": USER_AGENT,
  };

  // Primary: FxTwitter API (returns direct MP4 URL + duration in seconds)
  try {
    const fxRes = await fetch(`${fxBase}/i/status/${statusId}`, {
      headers,
      signal: AbortSignal.timeout(10_000),
    });
    if (fxRes.ok) {
      const data = (await fxRes.json()) as FxResponse;
      const candidates =
        data.tweet?.media?.videos ?? data.tweet?.media?.all ?? [];
      const video = candidates.find(
        (item) =>
          (item.type === "video" || item.type === "gif") && isHttpUrl(item.url)
      );
      if (video && isHttpUrl(video.url)) {
        return {
          url: video.url,
          duration:
            typeof video.duration === "number" && video.duration > 0
              ? video.duration
              : undefined,
        };
      }
      if (data.code === 200 && data.tweet) {
        return null;
      }
    }
  } catch {
    // Fall through to VxTwitter backup
  }

  // Fallback: VxTwitter API (returns direct MP4 URL + duration_millis)
  try {
    const vxRes = await fetch(`${vxBase}/i/status/${statusId}`, {
      headers,
      signal: AbortSignal.timeout(10_000),
    });
    if (vxRes.ok) {
      const data = (await vxRes.json()) as VxResponse;
      const video = data.media_extended?.find(
        (item) =>
          (item.type === "video" || item.type === "gif") && isHttpUrl(item.url)
      );
      if (video && isHttpUrl(video.url)) {
        return {
          url: video.url,
          duration:
            typeof video.duration_millis === "number" &&
            video.duration_millis > 0
              ? video.duration_millis / 1000
              : undefined,
        };
      }
    }
  } catch {
    return null;
  }

  return null;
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

  const proc = Bun.spawn(
    [
      "ffmpeg",
      "-y",
      "-v",
      "error",
      "-t",
      String(MAX_DURATION_SECONDS),
      "-i",
      inputUrlOrPath,
      "-filter_complex",
      complexFilter,
      "-loop",
      "0",
      outputPath,
    ],
    { stdout: "ignore", stderr: "pipe" }
  );

  const [stderr, exitCode] = await Promise.all([
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  if (exitCode !== 0) {
    await cleanupFile(outputPath);
    throw new Error(`ffmpeg failed (${exitCode}): ${stderr.trim()}`);
  }

  return outputPath;
}

export async function cleanupFile(filePath: string): Promise<void> {
  await unlink(filePath).catch(() => {});
}

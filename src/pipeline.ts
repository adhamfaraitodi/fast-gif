import { unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const TWITTER_URL_REGEX =
  /https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/[^\s<>)"']+/gi;

const MAX_DURATION_SECONDS = 7;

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

interface CobaltPickerItem {
  type?: string;
  url?: string;
}

interface CobaltResponse {
  status?: string;
  url?: string;
  picker?: CobaltPickerItem[];
}

function isHttpUrl(value: unknown): value is string {
  return (
    typeof value === "string" &&
    (value.startsWith("https://") || value.startsWith("http://"))
  );
}

export async function fetchCobaltMp4Url(
  tweetUrl: string,
  apiUrl = process.env.COBALT_API_URL ?? "https://api.cobalt.tools/",
  apiKey = process.env.COBALT_API_KEY
): Promise<string | null> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/json",
  };
  if (apiKey) {
    headers.Authorization = `Api-Key ${apiKey}`;
  }

  const res = await fetch(apiUrl, {
    method: "POST",
    headers,
    body: JSON.stringify({ url: tweetUrl, convertGif: false }),
    signal: AbortSignal.timeout(15_000),
  });

  if (!res.ok) return null;

  const data = (await res.json()) as CobaltResponse;
  if (
    (data.status === "redirect" || data.status === "tunnel") &&
    isHttpUrl(data.url)
  ) {
    return data.url;
  }

  if (data.status === "picker" && Array.isArray(data.picker)) {
    const media = data.picker.find(
      (item) =>
        (item.type === "video" || item.type === "gif") && isHttpUrl(item.url)
    );
    return media?.url ?? null;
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
      "-vf",
      "fps=10,scale=256:-1:flags=lanczos",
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

import { unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DISCORD_CRAWLER_UA,
  type DirectGifResult,
  FFMPEG_CONCURRENCY,
  FFMPEG_THREADS,
  FFMPEG_TIMEOUT_MS,
  FFPROBE_TIMEOUT_MS,
  type GifMaxWidth,
  MAX_GIF_BYTES,
  MAX_GIF_DIMENSION,
  MAX_GIF_DURATION_SECONDS,
  MAX_GIF_WIDTH,
  USER_AGENT,
  isHttpUrl,
} from "./media";

const MIN_GIF_BYTES = 14; // 6-byte header + 7-byte Logical Screen Descriptor + 1-byte trailer (0x3B)
const GIF_TAIL_INSPECT_BYTES = 16;

function hasValidGifHeaderAndTrailer(
  head: Uint8Array,
  tail: Uint8Array,
  totalBytes: number
): boolean {
  if (totalBytes < MIN_GIF_BYTES || head.byteLength < 10 || tail.byteLength === 0) {
    return false;
  }
  // Exact GIF87a or GIF89a magic signature
  if (
    head[0] !== 0x47 ||
    head[1] !== 0x49 ||
    head[2] !== 0x46 ||
    head[3] !== 0x38 ||
    (head[4] !== 0x37 && head[4] !== 0x39) ||
    head[5] !== 0x61
  ) {
    return false;
  }
  const width = head[6]! | (head[7]! << 8);
  const height = head[8]! | (head[9]! << 8);
  if (
    width < 1 ||
    height < 1 ||
    width > MAX_GIF_DIMENSION ||
    height > MAX_GIF_DIMENSION
  ) {
    return false;
  }
  // Last non-zero byte (allowing trailing NUL padding) must be GIF Trailer 0x3B
  for (let i = tail.byteLength - 1; i >= 0; i--) {
    const b = tail[i]!;
    if (b === 0x00) continue;
    return b === 0x3b;
  }
  return false;
}

/** Validates in-memory GIF bytes (GIF87a/GIF89a header, 1..8192px dimensions, and 0x3B trailer). */
export function isValidGifBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < MIN_GIF_BYTES) return false;
  const tailStart = Math.max(0, bytes.byteLength - GIF_TAIL_INSPECT_BYTES);
  return hasValidGifHeaderAndTrailer(
    bytes.subarray(0, 10),
    bytes.subarray(tailStart),
    bytes.byteLength
  );
}

/** Validates an on-disk GIF by reading only its 10-byte header and 16-byte tail (O(1) RAM). */
export async function isValidGifFile(filePath: string): Promise<boolean> {
  try {
    const file = Bun.file(filePath);
    const size = file.size;
    if (size < MIN_GIF_BYTES) return false;
    const [head, tail] = await Promise.all([
      file.slice(0, 10).bytes(),
      file.slice(Math.max(0, size - GIF_TAIL_INSPECT_BYTES), size).bytes(),
    ]);
    return hasValidGifHeaderAndTrailer(head, tail, size);
  } catch {
    return false;
  }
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

/** Observability for perf tests: peak concurrent ffmpeg/ffprobe processes & peak RSS (bytes). */
export const ffmpegStats = { active: 0, peakActive: 0, peakRssBytes: 0 };

function withMediaSlot<T>(task: () => Promise<T>): Promise<T> {
  return ffmpegSlot(async () => {
    ffmpegStats.active++;
    ffmpegStats.peakActive = Math.max(ffmpegStats.peakActive, ffmpegStats.active);
    try {
      return await task();
    } finally {
      ffmpegStats.active--;
    }
  });
}

function recordMaxRss(proc: {
  resourceUsage?: () => { maxRSS?: number | bigint } | undefined;
}) {
  const maxRss = Number(proc.resourceUsage?.()?.maxRSS ?? 0);
  ffmpegStats.peakRssBytes = Math.max(ffmpegStats.peakRssBytes, maxRss);
}

function tempGifPath(): string {
  return join(tmpdir(), `fast-gif-${crypto.randomUUID()}.gif`);
}

function httpInputArgs(urlOrPath: string): string[] {
  return isHttpUrl(urlOrPath) ? ["-user_agent", DISCORD_CRAWLER_UA] : [];
}

function buildScalePrefix(maxWidth: GifMaxWidth, square = false): string {
  if (square) {
    const side = maxWidth === null ? "min(iw\\,ih)" : String(maxWidth);
    return `scale=${side}:${side}:flags=lanczos,`;
  }
  return maxWidth === null ? "" : `scale=min(${maxWidth}\\,iw):-1:flags=lanczos,`;
}

function runFfmpeg(
  args: string[],
  outputPath: string,
  errorLabel: string
): Promise<string> {
  return withMediaSlot(async () => {
    const proc = Bun.spawn(
      ["ffmpeg", "-y", "-v", "error", "-threads", FFMPEG_THREADS, ...args, outputPath],
      { stdout: "ignore", stderr: "pipe", timeout: FFMPEG_TIMEOUT_MS }
    );
    const [stderr, exitCode] = await Promise.all([
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    recordMaxRss(proc);

    if (exitCode !== 0) {
      await cleanupFile(outputPath);
      throw new Error(`${errorLabel} (${exitCode}): ${stderr.trim()}`);
    }
    if (!(await isValidGifFile(outputPath))) {
      await cleanupFile(outputPath);
      throw new Error(`${errorLabel}: invalid or empty GIF output`);
    }
    return outputPath;
  });
}

export async function convertToGif(
  inputUrlOrPath: string,
  outputPath = tempGifPath(),
  maxWidth: GifMaxWidth = MAX_GIF_WIDTH,
  square = false
): Promise<string> {
  const complexFilter =
    `fps=10,${buildScalePrefix(maxWidth, square)}split[s0][s1];` +
    `[s0]palettegen=stats_mode=diff[p];` +
    `[s1][p]paletteuse=dither=bayer:bayer_scale=5`;

  // -t placed before -i trims input stream read to the first 8 seconds
  return runFfmpeg(
    [
      ...httpInputArgs(inputUrlOrPath),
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
  outputPath = tempGifPath(),
  maxWidth: GifMaxWidth = MAX_GIF_WIDTH,
  square = false
): Promise<string> {
  const complexFilter =
    `${buildScalePrefix(maxWidth, square)}split[s0][s1];` +
    `[s0]palettegen[p];` +
    `[s1][p]paletteuse=dither=bayer:bayer_scale=5`;

  return runFfmpeg(
    [
      ...httpInputArgs(inputUrlOrPath),
      "-i",
      inputUrlOrPath,
      "-filter_complex",
      complexFilter,
      "-frames:v",
      "1",
    ],
    outputPath,
    "ffmpeg image convert failed"
  );
}

export async function resizeGif(
  inputUrlOrPath: string,
  outputPath = tempGifPath(),
  maxWidth: GifMaxWidth = MAX_GIF_WIDTH,
  square = false
): Promise<string> {
  const complexFilter =
    `${buildScalePrefix(maxWidth, square)}split[s0][s1];` +
    `[s0]palettegen[p];` +
    `[s1][p]paletteuse=dither=bayer:bayer_scale=5:alpha_threshold=128`;

  return runFfmpeg(
    [
      ...httpInputArgs(inputUrlOrPath),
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
    "ffmpeg gif resize failed"
  );
}

export async function getVideoDuration(mediaUrlOrPath: string): Promise<number> {
  return withMediaSlot(async () => {
    const proc = Bun.spawn(
      [
        "ffprobe",
        "-v",
        "error",
        ...httpInputArgs(mediaUrlOrPath),
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        mediaUrlOrPath,
      ],
      { stdout: "pipe", stderr: "pipe", timeout: FFPROBE_TIMEOUT_MS }
    );

    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    recordMaxRss(proc);

    if (exitCode !== 0) {
      throw new Error(`ffprobe failed (${exitCode}): ${stderr.trim()}`);
    }

    const duration = Number.parseFloat(stdout.trim());
    if (!Number.isFinite(duration)) {
      throw new Error(`Invalid duration output from ffprobe: "${stdout.trim()}"`);
    }

    return duration;
  });
}

export async function downloadDirectGif(
  gifUrl: string,
  maxBytes = MAX_GIF_BYTES,
  outputPath = tempGifPath()
): Promise<DirectGifResult> {
  try {
    const res = await fetch(gifUrl, {
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok || !res.body) return { status: "unavailable" };

    const rawLength = res.headers.get("content-length");
    const declaredLength =
      rawLength !== null && rawLength.trim() !== "" ? Number(rawLength) : Number.NaN;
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

    if (
      Number.isFinite(declaredLength) &&
      declaredLength >= 0 &&
      totalBytes !== declaredLength
    ) {
      return { status: "unavailable" };
    }

    if (totalBytes < MIN_GIF_BYTES) return { status: "unavailable" };

    const merged = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }

    if (!isValidGifBytes(merged)) {
      return { status: "unavailable" };
    }

    await Bun.write(outputPath, merged);
    return { status: "ok", path: outputPath };
  } catch {
    return { status: "unavailable" };
  }
}

export async function cleanupFile(filePath: string): Promise<void> {
  await unlink(filePath).catch(() => {});
}

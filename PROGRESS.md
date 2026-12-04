# Project Progress Summary (`fast-gif`) — Sprint 1 & Sprint 2 Complete

## 1. Environment & Stack Setup
- **Runtime**: Installed **Bun `1.4.5`** (latest) and initialized TypeScript module setup (`package.json`, `tsconfig.json`, `bun.lock`).
- **Media Extractor**: **FxTwitter API (`api.fxtwitter.com`)** with automatic fallback to **VxTwitter API (`api.vxtwitter.com`)** — zero self-hosting, no API key / Turnstile issues, direct `.mp4` URLs + duration metadata, multi-asset support, and quote-tweet media detection.
- **Media Tools**: Installed **FFmpeg `9.0.2`** (`ffmpeg` + `ffprobe`) for 2-pass custom-palette GIF conversion and fallback duration probing.
- **Dependencies**: Added `discord.js@^14.28.1` (production) and `@types/bun` + `typescript@^7` (`devDependencies`).

## 2. Core Implementation (Sprint 1 & Sprint 2 — Done)
- **Media Pipeline (`src/pipeline.ts`)**
  - `extractTwitterUrls`: Isolates `x.com/` and `twitter.com/` links from chat text, strips trailing punctuation, and deduplicates URLs.
  - `fetchTwitterMedia`: Returns all deduplicated video/GIF assets (`TwitterMedia[]`) in original post order from `media.all` + `media.videos` (or quoted tweets), with automatic fallback to VxTwitter.
  - `downloadDirectGif`: Streams direct `.gif` assets (`https://gif.fxtwitter.com/tweet_video/<id>.gif`) with early `Content-Length` + streaming byte cap (`<= 10 MB`) and `GIF8` magic-header validation — zero `ffprobe` / `ffmpeg` processing.
  - `isValidDuration` & `getVideoDuration`: Accepts videos up to **`20` seconds** (`0 < duration <= 20s`) directly from API metadata (skipping `ffprobe`), with automatic `ffprobe` fallback when duration is omitted.
  - `convertToGif` & `cleanupFile`: Auto-trims input streams to the **first `7` seconds** (`-t 7` before `-i` to stop reading remote streams early) and encodes via 2-pass custom-palette `ffmpeg` (`scale=min(160,iw):-1:flags=lanczos`, `palettegen=stats_mode=diff`, `paletteuse=dither=bayer:bayer_scale=5`, `10 FPS`).
- **Discord Gateway Bot (`src/bot.ts`, `index.ts`)**
  - Passively ignores bot messages and non-Twitter chat in sub-microsecond time.
  - Processes multiple video/GIF assets in a single post **in parallel** (`Promise.all` with per-asset error isolation so invalid/oversized items never block valid siblings).
  - Preserves original asset order, batches attachments automatically (`batchFilesBySize`) whenever combined GIF size exceeds Discord's `10 MB` cap, and guarantees deletion of all temporary files inside `finally`.

## 3. Containerization & CI/CD
- **Docker (`Dockerfile`, `.dockerignore`)**: Uses `oven/bun:latest` + `ffmpeg`, installs `--frozen-lockfile --production` dependencies only, and runs as non-root `USER bun`.
- **CI — GitHub Actions (`.github/workflows/ci-cd.yml`)**: Runs on pushes & PRs to `main` — checks out code, sets up Bun + FFmpeg, runs `bun install --frozen-lockfile`, `bun run typecheck`, `bun test`, and verifies `docker build .`.
- **CD — Railway**: Auto-deploys directly from `adhamfaraitodi/fast-gif` (`main`) via `Dockerfile`.

## 4. Verification & Performance Benchmarks
All **17/17 tests** (`bun test`, `81 assertions`) and strict typechecks (`bun run typecheck`) pass:
- `tests/pipeline.test.ts`: Regex isolation, `<= 20s` duration validation, multi-asset deduplicated FxTwitter/VxTwitter extraction + quote tweets, direct GIF download + streaming size cap, `160px` max width (no upscale), and `12s -> 7s` auto-trim verification.
- `tests/bot.test.ts`: Early exit on non-matching/bot messages, `<= 20s` metadata fast-path, direct GIF pass-through, concurrent multi-asset execution proof (`maxConcurrent === 3`), `> 10 MB` multi-attachment batch splitting, and guaranteed temp-file cleanup.
- `tests/performance.test.ts` (`bun run test:perf`):

| Metric | Measured Locally | Target Budget |
| :--- | :--- | :--- |
| Regex filter (10,000 messages) | `~0.7 - 4.0 ms` (`~0.07 - 0.40 µs`/msg) | `< 200 ms` |
| FxTwitter extract + duration (HTTP) | `~1.30 ms` (live RTT `~343 ms`) | `< 500 ms` |
| Single `15s -> 7s` auto-trim (`720p` -> `160px` GIF) | `~165.0 ms` | `< 8000 ms` |
| **4x Parallel** `15s -> 7s` `720p` multi-asset burst | **`~345.2 ms`** | `< 15000 ms` |
| Output `.gif` size (trimmed `7s`, `160px` palette) | `94.4 KB` | `< 10,240 KB` (Discord 10MB limit) |
| Peak Bun RSS (after 4x parallel burst) / Heap | `~56.2 MB` / `~7.79 MB` | `< 256 MB` (well within Railway Free tier) |

## 5. Sprint Checklist
- [x] **Sprint 1**: Core bot, FxTwitter + VxTwitter extractor, 2-pass `160px` palette GIF, direct GIF pass-through (`<= 10 MB`), Docker, GitHub Actions CI, and Railway live deployment.
- [x] **Sprint 2 — Ticket 1**: Max video duration raised to `20s` with automatic trim to the first `7s` (`-t 7` input stream cut).
- [x] **Sprint 2 — Ticket 2**: Multi-asset tweet extraction & parallel processing (`Promise.all` + order preservation + `10 MB` reply batching + full temp cleanup).

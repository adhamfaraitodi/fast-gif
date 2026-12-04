# Project Progress Summary (`fast-gif`) — Sprint 1 Live on Railway

## 1. Environment & Stack Setup
- **Runtime**: Installed **Bun `1.4.5`** (latest) and initialized TypeScript module setup (`package.json`, `tsconfig.json`, `bun.lock`).
- **Media Extractor**: **FxTwitter API (`api.fxtwitter.com`)** with automatic fallback to **VxTwitter API (`api.vxtwitter.com`)** — zero self-hosting, no API key / Turnstile issues, direct `.mp4` URL + duration metadata, and quote-tweet media detection.
- **Media Tools**: Installed **FFmpeg `9.0.2`** (`ffmpeg` + `ffprobe`) for 2-pass custom-palette GIF conversion and fallback duration probing.
- **Dependencies**: Added `discord.js@^14.28.1` (production) and `@types/bun` + `typescript@^7` (`devDependencies`).

## 2. Core Implementation (Sprint 1 MVP — Done)
- **Media Pipeline (`src/pipeline.ts`)**
  - `extractTwitterUrls`: Isolates `x.com/` and `twitter.com/` links from chat text, strips trailing punctuation, and deduplicates URLs.
  - `fetchTwitterMedia`: Extracts tweet status ID, queries `api.fxtwitter.com/i/status/:id` (fallback: `api.vxtwitter.com/i/status/:id`), inspects both `videos` + `all` + quoted tweets, detects Twitter GIFs (`type: "gif" | "animated_gif"` or `/tweet_video/` URLs), and maps GIFs to `https://gif.fxtwitter.com/tweet_video/<id>.gif`.
  - `downloadDirectGif`: Streams direct `.gif` assets with early `Content-Length` + streaming byte cap (`<= 10 MB` Discord limit) and `GIF8` magic-header validation — zero `ffprobe` / `ffmpeg` processing.
  - `isValidDuration` & `getVideoDuration`: Validates `0 < duration <= 7` seconds for regular videos immediately from API metadata (skipping `ffprobe`), with automatic `ffprobe` fallback when duration is omitted.
  - `convertToGif` & `cleanupFile`: Converts `<= 7s` videos via 2-pass custom-palette `ffmpeg` (`scale=min(160,iw):-1:flags=lanczos`, `palettegen=stats_mode=diff`, `paletteuse=dither=bayer:bayer_scale=5`, `10 FPS`) in system temp storage (`os.tmpdir()` / `/tmp`), and removes temporary files.
- **Discord Gateway Bot (`src/bot.ts`, `index.ts`)**
  - Connects to Discord (`Guilds`, `GuildMessages`, `MessageContent`) and logs `Ready!`.
  - Passively ignores bot messages and non-Twitter chat in sub-microsecond time.
  - Bypasses `ffprobe`/`ffmpeg` for Twitter GIFs (direct download + size check only, with FFmpeg fallback if `gif.fxtwitter.com` is unavailable).
  - Replies with the `.gif` attachment (without pinging the author) and guarantees temp-file deletion inside `finally` even on upload failure.

## 3. Containerization & CI/CD
- **Docker (`Dockerfile`, `.dockerignore`)**: Uses `oven/bun:latest` + `ffmpeg`, installs `--frozen-lockfile --production` dependencies only, and runs as non-root `USER bun`.
- **CI — GitHub Actions (`.github/workflows/ci-cd.yml`)**: Runs on pushes & PRs to `main` — checks out code, sets up Bun + FFmpeg, runs `bun install --frozen-lockfile`, `bun run typecheck`, `bun test`, and verifies `docker build .`.
- **CD — Railway**: Auto-deploys directly from `adhamfaraitodi/fast-gif` (`main`) via `Dockerfile` (with **Wait for CI** gating deploys until GitHub Actions passes).

## 4. Verification & Performance Benchmarks
All **14/14 tests** (`bun test`) and strict typechecks (`bun run typecheck`) pass:
- `tests/pipeline.test.ts`: Regex isolation, duration bounds (`6.5s`/`7.0s` pass, `7.1s` reject), FxTwitter/VxTwitter extraction (videos, `media.all` GIFs, quoted-tweet GIFs, `/tweet_video/` detection), direct GIF download + streaming size cap + magic-header check, and 2-pass palette `ffmpeg` (`512px -> 160px`, `120px -> 120px` no upscale).
- `tests/bot.test.ts`: Early exit on non-matching/bot messages, direct GIF pass-through (zero `ffprobe`/`ffmpeg`), oversized GIF skip, fallback on upstream error, metadata duration fast-path, and guaranteed temp-file cleanup.
- `tests/performance.test.ts` (`bun run test:perf`):

| Metric | Measured Locally | Target Budget |
| :--- | :--- | :--- |
| Regex filter (10,000 messages) | `~2.3 - 4.4 ms` (`~0.23 - 0.44 µs`/msg) | `< 200 ms` |
| FxTwitter extract + duration (HTTP) | `~1.3 ms` (live RTT `~343 ms`) | `< 500 ms` |
| `ffprobe` fallback (`7s` `720p@30fps` HTTP) | `~62 ms` | `< 3000 ms` |
| `ffmpeg` 2-pass palette (`7s` `720p` -> `160px` GIF) | `~175 ms` | `< 8000 ms` |
| Output `.gif` size (`7s` clip, `160px` palette) | `94.4 KB` | `< 10,240 KB` (Discord 10MB limit) |
| Peak Bun RSS / Heap Used | `~55.6 MB` / `~6.15 MB` | `< 256 MB` (well within Railway Free tier) |

## 5. Sprint 1 Status Checklist
- [x] Sprint 1 codebase, tests, performance benchmarks, and Dockerfile complete.
- [x] Replaced Cobalt dependency with zero-setup FxTwitter + VxTwitter fallback.
- [x] Upgraded GIF quality to 2-pass custom palette (`palettegen`/`paletteuse`) with max `160px` width.
- [x] Added direct GIF detection & size-checked pass-through (no FFmpeg processing for Twitter GIFs, plus quote-tweet support).
- [x] GitHub Actions CI (`typecheck` + `bun test` + `docker build`) configured.
- [x] Deployed and running live on **Railway**.

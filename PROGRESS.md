# Project Progress Summary (`fast-gif`) — Sprint 1 Live on Railway

## 1. Environment & Stack Setup
- **Runtime**: Installed **Bun `1.4.5`** (latest) and initialized TypeScript module setup (`package.json`, `tsconfig.json`, `bun.lock`).
- **Media Extractor**: Switched from Cobalt to **FxTwitter API (`api.fxtwitter.com`)** with automatic fallback to **VxTwitter API (`api.vxtwitter.com`)** — zero self-hosting, no API key / Turnstile issues, and direct `.mp4` URL + duration metadata in a single JSON call.
- **Media Tools**: Installed **FFmpeg `9.0.2`** (`ffmpeg` + `ffprobe`) for GIF conversion and fallback duration probing.
- **Dependencies**: Added `discord.js@^14.28.1` (production) and `@types/bun` + `typescript@^7` (`devDependencies`).

## 2. Core Implementation (Sprint 1 MVP — Done)
- **Media Pipeline (`src/pipeline.ts`)**
  - `extractTwitterUrls`: Isolates `x.com/` and `twitter.com/` links from chat text, strips trailing punctuation, and deduplicates URLs.
  - `fetchTwitterMedia`: Extracts tweet status ID, queries `api.fxtwitter.com/i/status/:id` (with automatic fallback to `api.vxtwitter.com/i/status/:id`), enforces `http(s)://` URL safety, and returns `{ url, duration }`.
  - `isValidDuration` & `getVideoDuration`: Validates `0 < duration <= 7` seconds immediately from API metadata (skipping `ffprobe` network calls on standard videos), and automatically falls back to `ffprobe` when duration metadata is absent (e.g. `duration_millis: 0` GIFs).
  - `convertToGif` & `cleanupFile`: Converts valid clips via `ffmpeg` to `256px` width (`lanczos`), `10 FPS` `.gif` in system temp storage (`os.tmpdir()` / `/tmp`), and removes temporary files.
- **Discord Gateway Bot (`src/bot.ts`, `index.ts`)**
  - Connects to Discord (`Guilds`, `GuildMessages`, `MessageContent`) and logs `Ready!`.
  - Passively ignores bot messages and non-Twitter chat in sub-microsecond time.
  - Replies with the generated `.gif` attachment (without pinging the author) and guarantees temp-file deletion inside a `finally` block even on upload failure.
  - Exposes an optional lightweight `OK` HTTP responder if `PORT` is configured.

## 3. Containerization & CI/CD
- **Docker (`Dockerfile`, `.dockerignore`)**: Uses `oven/bun:latest` + `ffmpeg`, installs `--frozen-lockfile --production` dependencies only, and runs as non-root `USER bun`.
- **CI — GitHub Actions (`.github/workflows/ci-cd.yml`)**: Runs on pushes & PRs to `main` — checks out code, sets up Bun + FFmpeg, runs `bun install --frozen-lockfile`, `bun run typecheck`, `bun test`, and verifies `docker build .`.
- **CD — Railway**: Auto-deploys directly from `adhamfaraitodi/fast-gif` (`main`) via `Dockerfile` (with **Wait for CI** gating deploys until GitHub Actions passes).

## 4. Verification & Performance Benchmarks
All **11/11 tests** (`bun test`) and strict typechecks (`bun run typecheck`) pass:
- `tests/pipeline.test.ts`: Regex isolation, duration bounds (`6.5s`/`7.0s` pass, `7.1s` reject), FxTwitter primary + VxTwitter fallback + photo-tweet skip, and real `ffprobe` + `ffmpeg` `256px` GIF generation & cleanup.
- `tests/bot.test.ts`: Early exit on non-matching/bot messages, fast-path skipping `ffprobe` when metadata provides duration, `ffprobe` fallback when omitted, and guaranteed temp-file cleanup on Discord upload errors.
- `tests/performance.test.ts` (`bun run test:perf`):

| Metric | Measured Locally | Target Budget |
| :--- | :--- | :--- |
| Regex filter (10,000 messages) | `~2.4 - 4.1 ms` (`~0.24 - 0.41 µs`/msg) | `< 200 ms` |
| FxTwitter extract + duration (HTTP) | `~1.28 ms` (live RTT `~343 ms`) | `< 500 ms` |
| `ffprobe` fallback (`7s` `720p@30fps` HTTP) | `~53.8 ms` | `< 3000 ms` |
| `ffmpeg` convert (`7s` `720p` -> `256px@10fps` GIF) | `~105.4 ms` | `< 8000 ms` |
| Fast-path total pipeline (no `ffprobe` needed) | `~106.7 ms` | `< 8500 ms` |
| Output `.gif` size (`7s` clip) | `161.4 KB` | `< 10,240 KB` (Discord 10MB limit) |
| Peak Bun RSS / Heap Used | `~55.6 MB` / `~6.13 MB` | `< 256 MB` (well within Railway Free tier) |

## 5. Sprint 1 Status Checklist
- [x] Sprint 1 codebase, tests, performance benchmarks, and Dockerfile complete.
- [x] Replaced Cobalt dependency with zero-setup FxTwitter + VxTwitter fallback.
- [x] GitHub Actions CI (`typecheck` + `bun test` + `docker build`) configured.
- [x] Deployed and running live on **Railway**.
- [ ] Enable **Wait for CI** in Railway Service Settings (so Railway deploys only after GitHub Actions CI passes) and push this workflow cleanup to `origin/main`.

# Project Progress Summary (`fast-gif`)

## 1. Environment & Stack Setup
- **Runtime**: Installed **Bun `1.4.5`** (latest) and initialized TypeScript module setup (`package.json`, `tsconfig.json`, `bun.lock`).
- **Media Tools**: Installed **FFmpeg `9.0.2`** (`ffmpeg` + `ffprobe`) for duration probing and GIF encoding.
- **Dependencies**: Added `discord.js@^14.28.1` (production) and `@types/bun` + `typescript@^7` (`devDependencies`).

## 2. Core Implementation (Sprint 1 MVP)
- **Media Pipeline (`src/pipeline.ts`)**
  - `extractTwitterUrls`: Isolates `x.com/` and `twitter.com/` links from chat text, strips trailing punctuation, and deduplicates URLs.
  - `fetchCobaltMp4Url`: Queries Cobalt (`POST /` with `Accept: application/json`, `convertGif: false`, 15s timeout, optional `COBALT_API_URL` & `COBALT_API_KEY`) and extracts direct `.mp4` streams from `redirect`, `tunnel`, or `picker` responses while enforcing `http(s)://` URL safety.
  - `getVideoDuration` & `isValidDuration`: Probes remote/local stream duration via `ffprobe` and accepts only `0 < duration <= 7` seconds.
  - `convertToGif` & `cleanupFile`: Converts valid clips via `ffmpeg` to `256px` width (`lanczos`), `10 FPS` `.gif` in system temp storage (`os.tmpdir()` / `/tmp`), and removes temporary files.
- **Discord Gateway Bot (`src/bot.ts`, `index.ts`)**
  - Connects to Discord (`Guilds`, `GuildMessages`, `MessageContent`) and logs `Ready!`.
  - Passively filters out bot messages and non-Twitter chat in sub-microsecond time.
  - Replies with the generated `.gif` attachment (without pinging the author) and guarantees temp-file deletion inside a `finally` block even on upload failure.
  - Exposes an automatic lightweight `OK` HTTP responder when `PORT` is set so **Render Free Web Services** pass port health checks.

## 3. Containerization & CI/CD
- **Docker (`Dockerfile`, `.dockerignore`)**: Uses `oven/bun:latest` + `ffmpeg`, installs `--frozen-lockfile --production` dependencies only, and runs as non-root `USER bun`.
- **GitHub Actions (`.github/workflows/ci-cd.yml`)**:
  - **`ci` job**: Runs on pushes & PRs to `main` — checks out code, sets up Bun + FFmpeg, runs `bun install --frozen-lockfile`, `bun run typecheck`, `bun test`, and verifies `docker build .`.
  - **`deploy` job**: Runs after green `ci` on `main` — triggers `RENDER_DEPLOY_HOOK_URL` if configured, or defers cleanly to Render's native **After CI checks pass** auto-deploy.

## 4. Verification & Performance Benchmarks
All **11/11 tests** (`bun test`) and strict typechecks (`bun run typecheck`) pass:
- `tests/pipeline.test.ts`: Regex isolation, duration bounds (`6.5s`/`7.0s` pass, `7.1s` reject), Cobalt response handling, and real `ffprobe` + `ffmpeg` `256px` GIF generation & cleanup.
- `tests/bot.test.ts`: Early exit on non-matching/bot messages and guaranteed temp-file cleanup on Discord upload errors.
- `tests/performance.test.ts` (`bun run test:perf`):

| Metric | Measured Locally | Target Budget |
| :--- | :--- | :--- |
| Regex filter (10,000 messages) | `~2.3 - 4.5 ms` (`~0.23 - 0.45 µs`/msg) | `< 200 ms` |
| `ffprobe` duration (`7s` `720p@30fps` HTTP) | `~61 ms` | `< 3000 ms` |
| `ffmpeg` convert (`7s` `720p` -> `256px@10fps` GIF) | `~93 - 124 ms` | `< 8000 ms` |
| Output `.gif` size (`7s` clip) | `161.4 KB` | `< 10,240 KB` (Discord 10MB limit) |
| Peak Bun RSS / Heap Used | `~55.7 MB` / `~6.15 MB` | `< 256 MB` (Render Free `512 MB`) |

## 5. Remaining Setup Checklist
- [ ] Finish deploying/configuring your **Cobalt** instance (`COBALT_API_URL` + optional `COBALT_API_KEY`).
- [ ] Create Discord Bot in Developer Portal, enable **Message Content Intent**, and copy `DISCORD_TOKEN`.
- [ ] Commit and push latest CI/CD & test files to `origin/main`.
- [ ] Create **Render Free Web Service** (Docker runtime), set `DISCORD_TOKEN` & `COBALT_API_URL`, and enable **Auto-Deploy: After CI checks pass** (or set `RENDER_DEPLOY_HOOK_URL` in GitHub Secrets).
- [ ] *(Optional)* Add a free 10-minute HTTP monitor (e.g. UptimeRobot / cron-job.org) to keep the Render Free Web Service from sleeping after 15 minutes of idle HTTP traffic.

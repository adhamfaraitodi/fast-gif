# Project Progress Summary (`fast-gif`) — Sprint 1, Sprint 2 & Sprint 3 Complete

## 1. Environment & Stack Setup
- **Runtime**: **Bun `1.4.5`** + TypeScript (`package.json`, `tsconfig.json`, `bun.lock`).
- **Supported Sources (Zero API Keys Required)**:
  - **Twitter / X** (`x.com`, `twitter.com`): **FxTwitter API** (`api.fxtwitter.com`) with automatic fallback to **VxTwitter API** (`api.vxtwitter.com`) for videos, GIFs, static photos, multi-asset posts, and quote tweets.
  - **TikTok** (`tiktok.com`, `vt.tiktok.com`, `vm.tiktok.com`): **TikWM API** (`tikwm.com/api`) with **`20s` timeout** (covering TikWM's `~11s` mobile-node fallback on restricted web-embeds) + **1x automatic rate-limit retry** for watermark-free videos and photo-carousel slides.
  - **Direct User Uploads (`@bot` Tag / Reply)**: Processes up to **4 media attachments** (`MAX_UPLOAD_ATTACHMENTS = 4`, **`<= 4 MB` each** via `MAX_UPLOAD_BYTES`) when `<@botId>` is explicitly mentioned on an upload or reply to an existing media message.
  - *(Tenor & Klipy intentionally excluded because Discord already renders native ⭐ Favorite embeds for them.)*
- **Media Tools**: **FFmpeg `9.0.2`** (`ffmpeg` + `ffprobe`) for 2-pass custom-palette video/image/GIF conversion and fallback duration probing.

## 2. Core Implementation (`src/pipeline.ts`, `src/bot.ts`, `index.ts`)
- `extractSupportedUrls` & `isBotMentioned`: Passively isolates Twitter/X and TikTok links and detects explicit `<@id>` / `<@!id>` mentions in sub-microsecond time while ignoring unmentioned uploads, Tenor, Klipy, and unrelated chat.
- `extractUploadedMedia`: Classifies Discord attachments (`image/jpeg|png|bmp`, `image/gif|webp`, `video/*`, plus filename extension fallback for mobile `application/octet-stream` uploads), skips non-media or `> 4 MB` (`MAX_UPLOAD_BYTES`) files, and enforces `MAX_UPLOAD_ATTACHMENTS = 4`.
- `fetchMediaFromUrl`: Unified multi-platform router dispatching to `fetchTwitterMedia` or `fetchTikTokMedia`.
- `downloadDirectGif`: Streams direct Twitter `.gif` assets (`<= 10 MB` + `GIF8` magic header) without spawning `ffprobe` or `ffmpeg`.
- `resizeGif`: Downscales user-uploaded `.gif` and `.webp` (static or animated) attachments (`<= 4 MB`) to max `160px` width using 2-pass custom palette (`alpha_threshold=128`) while preserving original animation timing and transparency.
- `convertImageToGif`: Converts static photos into compact (`~8 KB`) max `160px` 1-frame custom-palette `.gif` files so Discord users can ⭐ Favorite them as free stickers.
- `isValidDuration`, `getVideoDuration`, & `convertToGif`: Accepts link videos up to **`25` seconds** (`MAX_INPUT_DURATION_SECONDS = 25`) and user-uploaded videos up to **`20` seconds** (`MAX_UPLOAD_DURATION_SECONDS = 20`), auto-trims input stream reads to the **first `8` seconds** (`-t 8` before `-i`), and encodes via 2-pass custom-palette `ffmpeg` (`scale=min(160,iw):-1:flags=lanczos`, `palettegen=stats_mode=diff`, `paletteuse=dither=bayer:bayer_scale=5`, `10 FPS`).
- `runFfmpeg` + `createLimiter`: All ffmpeg work (video, image, GIF/WebP) shares one runner — **max `2` concurrent ffmpeg processes globally** (`FFMPEG_CONCURRENCY`, FIFO queue), **`-threads 2`** (~`41–53 MB` RSS per process vs `~93 MB` default), and a **`60s` kill timeout** so a hung process can never hold a slot forever.
- `processMessage`: Processes mixed multi-asset posts and `@bot` uploads **in parallel** (`Promise.all` with per-asset error isolation), preserves order, batches replies under Discord's `10 MB` / `10-file` limits, and cleans up all temporary files in `finally`.

## 3. Containerization & CI/CD
- **Docker (`Dockerfile`, `.dockerignore`)**: `oven/bun:latest` + static **FFmpeg `9.0.2`** (`mwader/static-ffmpeg:9.0.2-1`, build fails if `webp_anim` decoder missing), `--frozen-lockfile --production`, non-root `USER bun`.
- **CI — GitHub Actions (`.github/workflows/ci-cd.yml`)**: Installs the same static FFmpeg `9.0.2`, runs `bun run typecheck`, `bun test`, and `docker build .` on pushes/PRs to `main`.
- **CD — Railway**: Auto-deploys directly from `adhamfaraitodi/fast-gif` (`main`) via `Dockerfile`.

## 4. Verification & Sprint 3 Performance Benchmarks
All **29/29 tests** (`bun test`) and strict typechecks (`bun run typecheck`) pass:

| Metric | Measured Locally | Target Budget |
| :--- | :--- | :--- |
| Regex non-match (`10,000` msgs) | `~0.7 – 1.5 ms` (`~0.07 – 0.15 µs`/msg) | `< 200 ms` |
| Regex X + TikTok match (`10,000` msgs) | `~6.0 – 9.3 ms` (`~0.60 – 0.93 µs`/msg) | `< 200 ms` |
| Static `1200x1200` JPG -> `160px` 1-frame GIF | **`~60.6 ms` (`8.0 KB`)** | `< 1500 ms` (`< 50 KB`) |
| Direct `1 MB` GIF pass-through / `15 MB` abort | `~3.9 ms` / `~8.5 ms` | `< 200 ms` |
| Single `20s -> 8s` auto-trim (`720p` -> `160px` GIF) | `~163.7 ms` (`108.2 KB`) | `< 8000 ms` |
| **4x** `20s -> 8s` `720p` burst (queued, max 2 concurrent) | **`~386 ms`** | `< 15000 ms` |
| Peak Bun RSS (after 4x parallel) / Heap Used | `~64.4 MB` / `~8.09 MB` | `< 256 MB` |
| FFmpeg peak RSS per process (`-threads 2`) | **`~41 MB`** (was `~93 MB` on noisy 720p) | `< 100 MB` |
| Worst-case total RAM (Bun + 2 concurrent FFmpeg) | **`~146 MB`** (was unbounded: `~430 MB` per 4-video message) | `< 300 MB` |

## 5. Sprint Checklist
- [x] **Sprint 1**: Core bot, FxTwitter + VxTwitter extractor, 2-pass `160px` palette GIF, direct GIF pass-through (`<= 10 MB`), Docker, GitHub Actions CI, and Railway deployment.
- [x] **Sprint 2**: Max video duration `20s` with `7s` auto-trim + parallel multi-asset processing & `10 MB` reply batching.
- [x] **Sprint 3**: Static image -> 1-frame `160px` GIF, **TikTok** URL support (`20s` timeout + 1x rate-limit retry), link video acceptance raised to **`25s`** + **`8s`** auto-trim, and **`@bot` user media upload / reply** (max **4** attachments, **`<= 4 MB`** per asset, **`<= 20s`** video acceptance, **`160px` GIF downscaler**), **static + animated WebP upload -> GIF**, FFmpeg pinned to **`9.0.2`** in Docker & CI.

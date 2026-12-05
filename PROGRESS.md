# Project Progress Summary (`fast-gif`) — Sprint 1, Sprint 2 & Sprint 3 Complete

## 1. Environment & Stack Setup
- **Runtime**: **Bun `1.4.5`** + TypeScript (`package.json`, `tsconfig.json`, `bun.lock`).
- **Supported Platforms (Zero API Keys Required)**:
  - **Twitter / X** (`x.com`, `twitter.com`): **FxTwitter API** (`api.fxtwitter.com`) with automatic fallback to **VxTwitter API** (`api.vxtwitter.com`) for videos, GIFs, static photos, multi-asset posts, and quote tweets.
  - **TikTok** (`tiktok.com`, `vt.tiktok.com`, `vm.tiktok.com`): **TikWM API** (`tikwm.com/api`) for watermark-free videos and photo-carousel slides.
  - **Tenor & Klipy** (`tenor.com`, `media*.tenor.com`, `klipy.com`, `klipy.co`, `static*.klipy.com`): Direct CDN `.gif` pass-through + OpenGraph share-page resolution using `Discordbot/2.0` User-Agent (bypassing Klipy standard UA `403`).
- **Media Tools**: **FFmpeg `9.0.2`** (`ffmpeg` + `ffprobe`) for 2-pass custom-palette video/image GIF conversion and fallback duration probing.

## 2. Core Implementation (`src/pipeline.ts`, `src/bot.ts`, `index.ts`)
- `extractSupportedUrls`: Passively isolates Twitter/X, TikTok, Tenor, and Klipy links from chat text in sub-microsecond time while ignoring unrelated links.
- `fetchMediaFromUrl`: Unified multi-platform router dispatching to `fetchTwitterMedia`, `fetchTikTokMedia`, or `fetchTenorOrKlipyMedia`.
- `downloadDirectGif`: Streams direct `.gif` assets (`<= 10 MB` early `Content-Length` + streaming cap + `GIF8` magic header) without spawning `ffprobe` or `ffmpeg`.
- `convertImageToGif`: Converts static photos (Twitter/X images & TikTok slides) into compact (`~8 KB`) max `160px` 1-frame custom-palette `.gif` files so Discord users can ⭐ Favorite them as free stickers.
- `isValidDuration`, `getVideoDuration`, & `convertToGif`: Accepts videos up to **`25` seconds** (`0 < duration <= 25s`), auto-trims input stream reads to the **first `8` seconds** (`-t 8` before `-i`), and encodes via 2-pass custom-palette `ffmpeg` (`scale=min(160,iw):-1:flags=lanczos`, `palettegen=stats_mode=diff`, `paletteuse=dither=bayer:bayer_scale=5`, `10 FPS`).
- `processMessage`: Processes mixed multi-asset posts (videos + GIFs + static images) **in parallel** (`Promise.all` with per-asset error isolation), preserves post order, batches replies under Discord's `10 MB` / `10-file` limits, and cleans up all temporary files in `finally`.

## 3. Containerization & CI/CD
- **Docker (`Dockerfile`, `.dockerignore`)**: `oven/bun:latest` + `ffmpeg`, `--frozen-lockfile --production`, non-root `USER bun`.
- **CI — GitHub Actions (`.github/workflows/ci-cd.yml`)**: Runs `bun run typecheck`, `bun test`, and `docker build .` on pushes/PRs to `main`.
- **CD — Railway**: Auto-deploys directly from `adhamfaraitodi/fast-gif` (`main`) via `Dockerfile`.

## 4. Verification & Sprint 3 Performance Benchmarks
All **23/23 tests** (`bun test`) and strict typechecks (`bun run typecheck`) pass:

| Metric | Measured Locally | Target Budget |
| :--- | :--- | :--- |
| Regex non-match (`10,000` msgs) | `~1.10 ms` (`0.11 µs`/msg) | `< 200 ms` |
| Regex 4-platform match (`10,000` msgs) | `~8.86 ms` (`0.886 µs`/msg) | `< 200 ms` |
| Static `1200x1200` JPG -> `160px` 1-frame GIF | **`~71.6 ms` (`8.0 KB`)** | `< 1500 ms` (`< 50 KB`) |
| Direct `1 MB` GIF pass-through / `15 MB` abort | `~4.4 ms` / `~23.3 ms` | `< 200 ms` |
| Single `20s -> 8s` auto-trim (`720p` -> `160px` GIF) | `~197.7 ms` (`108.2 KB`) | `< 8000 ms` |
| **4x Parallel** `20s -> 8s` `720p` multi-asset burst | **`~384.6 ms`** | `< 15000 ms` |
| Peak Bun RSS (after 4x parallel) / Heap Used | `~66.1 MB` / `~9.66 MB` | `< 256 MB` (Railway Free tier safe) |

## 5. Sprint Checklist
- [x] **Sprint 1**: Core bot, FxTwitter + VxTwitter extractor, 2-pass `160px` palette GIF, direct GIF pass-through (`<= 10 MB`), Docker, GitHub Actions CI, and Railway deployment.
- [x] **Sprint 2**: Max video duration `20s` with `7s` auto-trim + parallel multi-asset processing & `10 MB` reply batching.
- [x] **Sprint 3**: Static image -> 1-frame `160px` GIF (`x.com`/`twitter.com` & TikTok slides), multi-platform URL support (**TikTok**, **Tenor**, **Klipy**), max video acceptance raised to **`25s`**, and auto-trim raised to **`8s`**.

# Project Progress Summary (`fast-gif`) — Sprint 1, Sprint 2, Sprint 3, Sprint 4 & Sprint 55 Complete

## 1. Environment & Stack Setup
- **Runtime**: **Bun `1.4.5`** + TypeScript (`package.json`, `tsconfig.json`, `bun.lock`).
- **Supported Sources (Zero API Keys Required)**:
  - **X & Embed Fixers** (`x.com`, `fixupx.com`, `cunnyx.com`, `fixvx.com` — legacy `twitter.com` dropped): **FxTwitter API** (`api.fxtwitter.com`) with automatic fallback to **VxTwitter API** (`api.vxtwitter.com` + `qrtURL` follow-up) for videos, GIFs (`transcode_url` & MP4 `formats` fallback), static photos, mixed image+video posts, and combined main + quote tweets (`src/extractors/twitter.ts`).
  - **TikTok** (`tiktok.com`, `vt.tiktok.com`, `vm.tiktok.com`): **TikWM API** (`tikwm.com/api`) with **`20s` timeout** + **1x automatic rate-limit retry** for watermark-free videos and photo-carousel slides (`src/extractors/tiktok.ts`).
  - **Instagram Reels & Posts** (`instagram.com/reel/...`, `/reels/...`, `/p/...`, `/{user}/reel|p/...`, `/share/reel|p/...`): Zero-key InstaFix/proxy resolver (`uuinstagram.com` -> `eeinstagram.com` -> `hhinstagram.com`) supporting Reels, `/p/` single photos, multi-slide carousels (up to 4 slides or `?img_index=N`), and `/p/` videos (`src/extractors/instagram.ts`).
  - **Facebook Reels, Videos & Share Posts** (`facebook.com/share/r|v|p/...`, `/reel/...`, `/watch...`, `/photo...`, `/{page}/videos|posts/...`, `fb.watch/...`): Zero-key **Facebed** OGP resolver (`facebed.com` + `fb.watch` shortlink redirect resolution) extracting direct `fbcdn.net` MP4 streams and photo assets (`src/extractors/facebook.ts`).
  - **Direct User Uploads & Post-GIF Rename (`@bot` Tag / Reply & `-rn`)**: Processes up to **4 media attachments** (`MAX_UPLOAD_ATTACHMENTS = 4`, **`<= 4 MB` each** via `MAX_UPLOAD_BYTES`) when `<@botId>` is explicitly mentioned on an upload or reply, supports upfront custom naming (`-rn <name>` on links, `@bot <name>` on uploads), and supports zero-FFmpeg post-facto `.gif` renaming by replying `@bot <name>` to a bot GIF message (`src/media.ts`, `src/bot.ts`).
  - *(Tenor & Klipy intentionally excluded because Discord already renders native ⭐ Favorite embeds for them.)*
- **Media Tools**: **FFmpeg `9.0.2`** (`ffmpeg` + `ffprobe`) for 2-pass custom-palette video/image/GIF/WebP conversion and fallback duration probing (`src/ffmpeg.ts`).

## 2. Modular Architecture (`src/` & `tests/`)
- `src/media.ts`: Zero-dependency leaf module holding constants, shared interfaces, URL regex extractors (`extractSupportedUrls`, `extractTwitterUrls` with `://` plain-chat fast-exit for `x.com`/`fixupx.com`/`cunnyx.com`/`fixvx.com` + TikTok/IG/FB), `extractTwitterStatusId`, `isValidDuration`, `extractUploadedMedia`, custom GIF name parsing/sanitization (`sanitizeGifName`, `extractGifName`), and bot GIF attachment stream extraction (`extractBotGifMedia`).
- `src/ffmpeg.ts`: `createLimiter` + `withMediaSlot` (**max `2` concurrent `ffmpeg` + `ffprobe` processes globally**, `-threads 1`, `60s` `ffmpeg` & `20s` `ffprobe` kill timeouts), `convertToGif` (`8s` stream auto-trim, `160px` `10 FPS` 2-pass palette), `convertImageToGif` (1-frame `160px` GIF), `resizeGif` (`160px` animated GIF/WebP downscaler with `alpha_threshold=128`), `getVideoDuration`, `downloadDirectGif` (`<= 10 MB` + `GIF8` magic check), and `cleanupFile`.
- `src/extractors/`:
  - `ogp.ts`: Shared `parseOgpMediaMeta` (HTML entity decoding + carousel poster deduplication) & `resolveMediaRedirect` used by Instagram & Facebook.
  - `twitter.ts`, `tiktok.ts`, `instagram.ts`, `facebook.ts`: Isolated per-platform extractors.
  - `index.ts`: Unified `fetchMediaFromUrl` host router.
- `src/pipeline.ts`: Thin 3-line public barrel re-exporting `./media`, `./ffmpeg`, and `./extractors`.
- `src/bot.ts` & `index.ts`: Zero-cache `discord.js` client (`Options.cacheWithLimits`: `MessageManager: 0`, `UserManager`/`GuildMemberManager` keeping only `client.user`), idempotent `SIGTERM`/`SIGINT` graceful shutdown (`registerGracefulShutdown` -> `client.destroy()` + health server stop), per-tweet status ID deduplication (`seenTweetIds`), custom GIF `{ attachment, name }` formatting (`formatReplyFiles`), zero-FFmpeg bot-reply stream rename, parallel per-asset conversion, `<= 10 MB` / `<= 10-file` reply batching, and deterministic temp-file cleanup.
- `src/bot.ts` & `index.ts`: Zero-cache `discord.js` client (`Options.cacheWithLimits`: `MessageManager: 0`, `UserManager`/`GuildMemberManager` keeping only `client.user`), idempotent `SIGTERM`/`SIGINT` graceful shutdown (`registerGracefulShutdown` -> `client.destroy()` + health server stop), per-tweet status ID deduplication (`seenTweetIds`), custom GIF `{ attachment, name }` formatting (`formatReplyFiles`), zero-FFmpeg bot-reply stream rename, parallel per-asset conversion, `<= 10 MB` / `<= 10-file` reply batching, and deterministic temp-file cleanup.
- `tests/`: Domain-aligned test suites (`media.test.ts`, `extractors.test.ts`, `ffmpeg.test.ts`, `bot.test.ts`, `performance.test.ts`).

## 3. Containerization & CI/CD
- **Docker (`Dockerfile`, `.dockerignore`)**: `oven/bun:latest` + static **FFmpeg `9.0.2`** (`mwader/static-ffmpeg:9.0.2-1`, build fails if `webp_anim` decoder missing), `--frozen-lockfile --production`, non-root `USER bun`.
- **CI — GitHub Actions (`.github/workflows/ci-cd.yml`)**: Uses `actions/checkout@v5` (Node 24 native), installs the same static FFmpeg `9.0.2`, runs `bun run typecheck`, `bun test`, and `docker build .` on pushes/PRs to `main`.
- **CD — Railway**: Auto-deploys directly from `adhamfaraitodi/fast-gif` (`main`) via `Dockerfile`.

## 4. Verification, Coverage & Performance Benchmarks
All **4141/4141 tests** (`268284` assertions across 5 test files, **`96.67%` function / `97.49%` line coverage** via `bun run test:coverage`) and strict typechecks (`bun run typecheck`) pass:

| Metric | Measured Locally | Target Budget |
| :--- | :--- | :--- |
| Plain chat ignore (`10,000` msgs, `://` fast-exit) | `2.54 ms` (`0.254 µs`/msg) | `< 200 ms` |
| Multi-platform URL match (`10,000` msgs) | `15.22 ms` (`1.522 µs`/msg) | `< 200 ms` |
| Custom GIF `-rn` name parse (`10,000` msgs) | `6.35 ms` (`0.635 µs`/msg) | `< 200 ms` |
| Static `1200x1200` JPG -> `160px` 1-frame GIF | **`61.25 ms` (`8.0 KB`)** | `< 1500 ms` (`< 50 KB`) |
| Uploaded `320x320` GIF -> `160px` downscale | **`58.16 ms` (`21.3 KB`)** | `< 1500 ms` (`< 100 KB`) |
| Direct `1 MB` GIF pass-through / `15 MB` abort | `3.99 ms` / `9.39 ms` | `< 200 ms` |
| Post-GIF reply `@bot <name>` stream rename (`150 KB`) | **`1.77 ms`** (zero FFmpeg) | `< 200 ms` |
| Single `20s -> 8s` auto-trim (`720p` -> `160px` GIF) | `195.80 ms` (`108.2 KB`) | `< 8000 ms` |
| **4x** `20s -> 8s` `720p` burst (queued, max 2 concurrent) | **`425.85 ms`** | `< 15000 ms` |
| Peak Bun RSS (after 4x parallel) / Heap Used | `70.4 MB` / `9.10 MB` | `< 256 MB` |
| `ffmpeg` / `ffprobe` peak RSS per process (`-threads 1`) | **`37.6 MB`** Win / **`~98 MB`** static Linux | `< 130 MB` |
| Worst-case total RAM (Bun + 2 concurrent media procs) | **`145.7 MB`** Win / **`~260 MB`** static Linux | `< 340 MB` |

## 5. Sprint Checklist
- [x] **Sprint 1**: Core bot, FxTwitter + VxTwitter extractor, 2-pass `160px` palette GIF, direct GIF pass-through (`<= 10 MB`), Docker, GitHub Actions CI, and Railway deployment.
- [x] **Sprint 2**: Max video duration `20s` with `7s` auto-trim + parallel multi-asset processing & `10 MB` reply batching.
- [x] **Sprint 3**: Static image -> 1-frame `160px` GIF, **TikTok** (`20s` timeout + 1x retry), **Instagram Reels & `/p/` image/carousel posts**, **Facebook Reels/Videos/Share posts**, link video acceptance raised to **`25s`** + **`8s`** auto-trim, **`@bot` user media upload / reply** (max **4** attachments, **`<= 4 MB`** per asset, **`<= 20s`** video acceptance, **`160px` GIF + static/animated WebP downscaler**), FFmpeg pinned to **`9.0.2`** in Docker & CI, and Railway RAM optimization (`FFMPEG_CONCURRENCY = 2`, `-threads 1`, `60s` timeout).
- [x] **Sprint 4**: Modular refactor of `src/pipeline.ts` (`928` lines -> `media.ts`, `ffmpeg.ts`, `extractors/{ogp,twitter,tiktok,instagram,facebook,index}.ts`, and thin `pipeline.ts` barrel), domain test split (`tests/{media,extractors,ffmpeg}.test.ts`), X domain update (**`x.com`, `fixupx.com`, `cunnyx.com`, `fixvx.com`**, dropped `twitter.com`) + full **mixed X image + video** support (single tweet + main/quote tweet merge + per-tweet URL dedup), **zero-cache `discord.js`** (`Options.cacheWithLimits`), **`SIGTERM`/`SIGINT` graceful shutdown** (`registerGracefulShutdown`), global `max 2` limiter + `20s` timeout extended to `ffprobe`, and `://` fast-exit before URL regex matching.
- [x] **Sprint 5**: Custom GIF naming (`sanitizeGifName`, `extractGifName`, `formatReplyFiles`) supporting upfront naming via **`-rn <name>`** on links and **`@bot <name>`** on user media uploads/replies (`<name>.gif` or `<name>-1.gif`, `<name>-2.gif`), plus **zero-FFmpeg post-GIF stream rename** (`extractBotGifMedia` + `downloadDirectGif`, `<= 10 MB` + `GIF8` magic header) when replying `@bot <name>` to a bot GIF message.

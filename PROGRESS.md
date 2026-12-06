# Project Progress Summary (`fast-gif`) — Sprint 1, Sprint 2, Sprint 3, Sprint 4 & Sprint 5 Complete

## 1. Environment & Stack Setup
- **Runtime**: **Bun `1.4.5`** + TypeScript (`package.json`, `tsconfig.json`, `bun.lock`).
- **Supported Sources (Zero API Keys Required)**:
  - **X & Embed Fixers** (`x.com`, `fixupx.com`, `cunnyx.com`, `fixvx.com` — legacy `twitter.com` dropped): **FxTwitter API** (`api.fxtwitter.com`) with automatic fallback to **VxTwitter API** (`api.vxtwitter.com` + `qrtURL` follow-up) for videos, GIFs (`transcode_url` & MP4 `formats` fallback), static photos, mixed image+video posts, and combined main + quote tweets (`src/extractors/twitter.ts`).
  - **TikTok** (`tiktok.com`, `vt.tiktok.com`, `vm.tiktok.com`): **TikWM API** (`tikwm.com/api`) with **`20s` timeout** + **1x automatic rate-limit retry** for watermark-free videos and photo-carousel slides (`src/extractors/tiktok.ts`).
  - **Instagram Reels & Posts** (`instagram.com/reel/...`, `/reels/...`, `/p/...`, `/{user}/reel|p/...`, `/share/reel|p/...`): Zero-key InstaFix/proxy resolver (`uuinstagram.com` -> `eeinstagram.com` -> `hhinstagram.com`, skipping broken `.jpg` video-redirect fallbacks) supporting Reels, `/p/` single photos, multi-slide carousels (up to 4 slides or `?img_index=N`), and `/p/` videos (`src/extractors/instagram.ts`).
  - **Facebook Reels, Videos & Share Posts** (`facebook.com/share/r|v|p/...`, `/reel/...`, `/watch...`, `/photo...`, `/{page}/videos|posts/...`, `fb.watch/...`): Zero-key **Facebed** OGP resolver (`facebed.com` + `fb.watch` shortlink redirect resolution) extracting direct `fbcdn.net` MP4 streams and photo assets (`src/extractors/facebook.ts`).
  - **Direct User Uploads, ⭐ Favorited GIFs, Stickers & Custom Rename (`@bot` / `@Fast GIF` Role)**: Processes up to **4 media items** (`MAX_UPLOAD_ATTACHMENTS = 4`, **`<= 4 MB` each** on direct attachments via `MAX_UPLOAD_BYTES`) when `<@botId>` or the bot's managed `<@&roleId>` is mentioned on an upload or reply; supports upfront custom naming via `@bot <name>` on uploads, links, and replies, zero-FFmpeg post-facto `.gif` renaming on bot GIF messages and Favorited `<= 160px` Discord CDN GIFs (using refreshed `embeds` signed URLs), plus `@bot` conversion/renaming of `> 160px` Favorited GIFs/WebPs, Tenor/Klipy/Giphy `gifv` embeds, Discord Stickers (`PNG`, `APNG`, `GIF`), and forwarded message snapshots (`src/media.ts`, `src/bot.ts`).
  - *(Tenor & Klipy remain ignored in passive chat without `@bot` because Discord already renders native ⭐ Favorite embeds for them.)*
- **Media Tools**: **FFmpeg `9.0.2`** (`ffmpeg` + `ffprobe` with `Discordbot` `-user_agent` on HTTP streams) for 2-pass custom-palette video/image/GIF/WebP/APNG conversion and fallback duration probing (`src/ffmpeg.ts`).

## 2. Modular Architecture (`src/` & `tests/`)
- `src/media.ts`: Zero-dependency leaf module holding constants, shared interfaces, URL regex extractors (`extractSupportedUrls`, `extractTwitterUrls` with `://` plain-chat fast-exit for `x.com`/`fixupx.com`/`cunnyx.com`/`fixvx.com` + TikTok/IG/FB), `extractTwitterStatusId`, `isValidDuration`, `extractUploadedMedia`, `extractStickerMedia` (`PNG`/`APNG`/`GIF`), `extractEmbeddedMedia` (refreshed Discord CDN `embeds`, Tenor/Klipy `gifv`, direct media URL fallback), `@bot <name>` custom GIF name parsing/sanitization (`sanitizeGifName`, `extractGifName`), and bot GIF attachment stream extraction (`extractBotGifMedia`).
- `src/ffmpeg.ts`: `createLimiter` + `withMediaSlot` (**max `2` concurrent `ffmpeg` + `ffprobe` processes globally**, `-threads 1`, `60s` `ffmpeg` & `20s` `ffprobe` kill timeouts, `DISCORD_CRAWLER_UA` `-user_agent` on HTTP inputs), `convertToGif` (`8s` stream auto-trim, `160px` `10 FPS` 2-pass palette), `convertImageToGif` (1-frame `160px` GIF), `resizeGif` (`160px` animated GIF/WebP/APNG downscaler with `alpha_threshold=128`), `getVideoDuration`, `downloadDirectGif` (`<= 10 MB` + `GIF8` magic check), and `cleanupFile`.
- `src/extractors/`:
  - `ogp.ts`: Shared `parseOgpMediaMeta` (HTML entity decoding + carousel poster deduplication) & `resolveMediaRedirect` (rejecting static image redirects when expecting video) used by Instagram & Facebook.
  - `twitter.ts`, `tiktok.ts`, `instagram.ts`, `facebook.ts`: Isolated per-platform extractors.
  - `index.ts`: Unified `fetchMediaFromUrl` host router.
- `src/pipeline.ts`: Thin 3-line public barrel re-exporting `./media`, `./ffmpeg`, and `./extractors`.
- `src/bot.ts` & `index.ts`: Zero-cache `discord.js` client (`Options.cacheWithLimits`: `MessageManager: 0`, `UserManager`/`GuildMemberManager` keeping only `client.user`), idempotent `SIGTERM`/`SIGINT` graceful shutdown (`registerGracefulShutdown` -> `client.destroy()` + health server stop), `<@botId>` + managed `<@&roleId>` detection (`isBotMentioned`), cascading user media extraction (`attachments` -> `stickers` -> `embeds`/`content` -> `messageSnapshots`), per-tweet status ID deduplication (`seenTweetIds`), custom GIF `{ attachment, name }` formatting (`formatReplyFiles`), zero-FFmpeg bot/Favorite `.gif` stream rename, parallel per-asset conversion, `<= 10 MB` / `<= 10-file` reply batching, and deterministic temp-file cleanup.
- `tests/`: Domain-aligned test suites (`media.test.ts`, `extractors.test.ts`, `ffmpeg.test.ts`, `bot.test.ts`, `fxgif.test.ts`, `performance.test.ts`).

## 3. Containerization & CI/CD
- **Docker (`Dockerfile`, `.dockerignore`)**: `oven/bun:latest` + static **FFmpeg `9.0.2`** (`mwader/static-ffmpeg:9.0.2-1`, build fails if `webp_anim` decoder missing), `--frozen-lockfile --production`, non-root `USER bun`.
- **CI — GitHub Actions (`.github/workflows/ci-cd.yml`)**: Uses `actions/checkout@v5` (Node 24 native), installs the same static FFmpeg `9.0.2`, runs `bun run typecheck`, `bun test`, and `docker build .` on pushes/PRs to `main`.
- **CD — Railway**: Auto-deploys directly from `adhamfaraitodi/fast-gif` (`main`) via `Dockerfile`.

## 4. Verification, Coverage & Performance Benchmarks
All **49/49 tests** (`314` assertions across 6 test files, **`96.84%` function / `97.25%` line coverage** via `bun run test:coverage`) and strict typechecks (`bun run typecheck`) pass:

| Metric | Measured Locally | Target Budget |
| :--- | :--- | :--- |
| Plain chat ignore (`10,000` msgs, `://` fast-exit) | `3.17 ms` (`0.317 µs`/msg) | `< 200 ms` |
| Multi-platform URL match (`10,000` msgs) | `16.31 ms` (`1.631 µs`/msg) | `< 200 ms` |
| Custom GIF `@bot` name parse (`10,000` msgs) | `7.19 ms` (`0.719 µs`/msg) | `< 200 ms` |
| Static `1200x1200` JPG -> `160px` 1-frame GIF | **`60.63 ms` (`8.0 KB`)** | `< 1500 ms` (`< 50 KB`) |
| Uploaded `320x320` GIF -> `160px` downscale | **`71.73 ms` (`21.3 KB`)** | `< 1500 ms` (`< 100 KB`) |
| Direct `1 MB` GIF pass-through / `15 MB` abort | `2.65 ms` / `6.99 ms` | `< 200 ms` |
| Post-GIF reply `@bot <name>` stream rename (`150 KB`) | **`1.75 ms`** (zero FFmpeg) | `< 200 ms` |
| Single `20s -> 8s` auto-trim (`720p` -> `160px` GIF) | `211.61 ms` (`108.2 KB`) | `< 8000 ms` |
| **4x** `20s -> 8s` `720p` burst (queued, max 2 concurrent) | **`438.72 ms`** | `< 15000 ms` |
| Peak Bun RSS (after 4x parallel) / Heap Used | `70.0 MB` / `10.47 MB` | `< 256 MB` |
| `ffmpeg` / `ffprobe` peak RSS per process (`-threads 1`) | **`37.8 MB`** Win / **`~98 MB`** static Linux | `< 130 MB` |
| Worst-case total RAM (Bun + 2 concurrent media procs) | **`145.6 MB`** Win / **`~260 MB`** static Linux | `< 340 MB` |

## 5. Sprint Checklist
- [x] **Sprint 1**: Core bot, FxTwitter + VxTwitter extractor, 2-pass `160px` palette GIF, direct GIF pass-through (`<= 10 MB`), Docker, GitHub Actions CI, and Railway deployment.
- [x] **Sprint 2**: Max video duration `20s` with `7s` auto-trim + parallel multi-asset processing & `10 MB` reply batching.
- [x] **Sprint 3**: Static image -> 1-frame `160px` GIF, **TikTok** (`20s` timeout + 1x retry), **Instagram Reels & `/p/` image/carousel posts**, **Facebook Reels/Videos/Share posts**, link video acceptance raised to **`25s`** + **`8s`** auto-trim, **`@bot` user media upload / reply** (max **4** attachments, **`<= 4 MB`** per asset, **`<= 20s`** video acceptance, **`160px` GIF + static/animated WebP downscaler**), FFmpeg pinned to **`9.0.2`** in Docker & CI, and Railway RAM optimization (`FFMPEG_CONCURRENCY = 2`, `-threads 1`, `60s` timeout).
- [x] **Sprint 4**: Modular refactor of `src/pipeline.ts` (`928` lines -> `media.ts`, `ffmpeg.ts`, `extractors/{ogp,twitter,tiktok,instagram,facebook,index}.ts`, and thin `pipeline.ts` barrel), domain test split (`tests/{media,extractors,ffmpeg}.test.ts`), X domain update (**`x.com`, `fixupx.com`, `cunnyx.com`, `fixvx.com`**, dropped `twitter.com`) + full **mixed X image + video** support (single tweet + main/quote tweet merge + per-tweet URL dedup), **zero-cache `discord.js`** (`Options.cacheWithLimits`), **`SIGTERM`/`SIGINT` graceful shutdown** (`registerGracefulShutdown`), global `max 2` limiter + `20s` timeout extended to `ffprobe`, and `://` fast-exit before URL regex matching.
- [x] **Sprint 5**: Custom GIF naming (`sanitizeGifName`, `extractGifName`, `formatReplyFiles`) via **`@bot <name>`** on user media uploads, links, and replies (`<name>.gif` or `<name>-1.gif`, `<name>-2.gif`), **zero-FFmpeg post-GIF stream rename** (`extractBotGifMedia` + `downloadDirectGif`, `<= 10 MB` + `GIF8` magic header) on bot GIF messages & Favorited `<= 160px` Discord CDN GIFs (using refreshed `embeds` signed URLs), `@bot` / managed `@Bot` Role (`<@&roleId>`) reply & mention support for **⭐ Favorited GIFs** (`> 160px` GIF/WebP & Tenor/Klipy/Giphy `gifv` embeds), **Discord Stickers** (`PNG`, `APNG`, `GIF`), and **forwarded message snapshots**, plus hardened Instagram Reel fallback (`resolveMediaRedirect` rejecting `.jpg` thumbnail redirects + `Discordbot` `-user_agent` on HTTP `ffmpeg`/`ffprobe` inputs). **`gif.fxtwitter.com` X GIF links** (`/tweet_video/{id}.webp|gif|mp4`, FxTwitter's GIF mixer currently `HTTP 530`) rewrite to `video.twimg.com/tweet_video/{id}.mp4`; replying `@bot [name]` to an X/TikTok/IG/FB link message now converts it; `<1s` clips keep all native frames (`resizeGif`) and `resizeGif` caps input at `8s`.

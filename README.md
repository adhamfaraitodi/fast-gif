# fast-gif

Discord bot (Bun + `discord.js` + FFmpeg) that passively converts **Twitter/X**, **TikTok**, **Instagram (Posts & Reels)**, & **Facebook (Reels, Videos & Share Posts)** links — plus **user-uploaded media when tagging `@bot`** — into Favorite-able max `160px` `.gif` attachments:

- **Twitter GIF Pass-Through (`<= 10 MB`)**: Downloads `.gif` assets directly with size & `GIF8` magic-header validation only (zero FFmpeg processing), falling back to MP4 conversion if needed.
- **Link Videos (`<= 25s` input, auto-trimmed to first `8s`)**: Accepts Twitter/X, TikTok, Instagram, & Facebook videos/Reels up to `25` seconds (with `20s` timeout + 1x retry on TikTok, multi-tier InstaFix fallback on Instagram, and Facebed + `fb.watch` resolution on Facebook), auto-trims to the first `8` seconds, and encodes to a crisp max `160px`, `10 FPS` 2-pass custom-palette `.gif`.
- **Static Images -> 1-Frame GIF**: Converts static Twitter/X photos, TikTok photo-carousel slides, Instagram `/p/` image/carousel posts (`?img_index=N`, `/share/p/`), and Facebook `/share/p/` photo posts into compact (`~8–18 KB`) max `160px` 1-frame `.gif` files so Discord renders the ⭐ **Add to Favorites** button (free sticker behavior).
- **User Media Upload (`@bot` mention, max 4 attachments, `<= 4 MB` each)**: Upload images, GIFs, WebPs, or videos with `@bot` (or reply to an existing media message with `@bot`) to convert up to **4 media attachments** concurrently:
  - **Images** -> 1-frame `160px` GIF.
  - **GIFs & WebP (static or animated, e.g. saved Discord emoji)** -> downscaled to max `160px` GIF (preserving animation & transparency).
  - **Videos (`<= 20s`)** -> auto-trimmed to `8s` `160px` GIF.
- **Railway RAM Guard, Graceful Shutdown & Batching**: Zero-cache `discord.js` client (`Options.cacheWithLimits`), instant `SIGTERM`/`SIGINT` gateway disconnect (`client.destroy()` to prevent duplicate replies during Railway rolling deploys), global `ffmpeg` + `ffprobe` concurrency cap (`FFMPEG_CONCURRENCY = 2`, `-threads 1`, `60s`/`20s` kill timeouts), `://` plain-chat short-circuit, `<= 10 MB` / `<= 10-file` reply batching, and deterministic temp-file cleanup.

## Sprint Changelog

| Sprint | Area | What Changed |
| :--- | :--- | :--- |
| **Sprint 1** | Core Bot & Twitter/X MVP | Passive `x.com` / `twitter.com` listener, FxTwitter + VxTwitter fallback, `<= 15s` video -> `160px` `10 FPS` 2-pass custom-palette GIF, direct Twitter `.gif` pass-through (`<= 10 MB`), Dockerfile, GitHub Actions CI (`actions/checkout@v5`), and Railway CD. |
| **Sprint 2** | Auto-Trim & Multi-Asset | Raised video acceptance to `20s` with `7s` stream auto-trim (`-t` before `-i`), parallel multi-asset tweet & quote-tweet processing, and `<= 10 MB` / `<= 10-file` Discord reply batching. |
| **Sprint 3** | Multi-Platform, `@bot` Uploads, WebP & Railway Optimization | Added **TikTok** (`20s` timeout + 1x retry), **Instagram** (`/reel/`, `/p/` image & carousel posts, `?img_index=N`, `/share/`), & **Facebook** (`/share/r|v|p/`, `/reel/`, `/watch`, `fb.watch`); raised link video limit to **`25s`** (`8s` auto-trim); static image -> 1-frame `160px` GIF; **`@bot` user upload / reply** (max 4 files, `<= 4 MB` each, `<= 20s` video, **`160px` GIF + static/animated WebP downscaler**); pinned static **FFmpeg `9.0.2`** (`webp_anim`); and added global Railway RAM limiter (`max 2` FFmpeg processes, `-threads 1`). |
| **Sprint 4** | Modular Architecture, Zero-Cache & Graceful Shutdown | Split monolithic `src/pipeline.ts` (`928` lines) into `src/media.ts`, `src/ffmpeg.ts`, `src/extractors/{ogp,twitter,tiktok,instagram,facebook,index}.ts` + thin `src/pipeline.ts` barrel; split `tests/pipeline.test.ts` (`1,344` lines) into `tests/{media,extractors,ffmpeg}.test.ts`; configured **zero-cache `discord.js`** (`Options.cacheWithLimits`); added **`SIGTERM`/`SIGINT` graceful shutdown** (`client.destroy()`) for zero-duplicate Railway rolling deploys; routed `ffprobe` through the global `max 2` limiter (`20s` timeout); and added `://` fast-exit before URL regex matching. |

## Project Structure

```text
src/
├── bot.ts                  # Zero-cache Discord client, SIGTERM handler, @bot trigger & batching
├── media.ts                # Constants, types, URL regex, duration & upload validators
├── ffmpeg.ts               # Global FIFO concurrency limiter, FFmpeg/ffprobe & GIF downloader
├── pipeline.ts             # Public barrel re-exporting media, ffmpeg & extractors
└── extractors/
    ├── index.ts            # Unified fetchMediaFromUrl host router
    ├── ogp.ts              # Shared OGP <meta> & HTTP redirect helpers (Instagram/Facebook)
    ├── twitter.ts          # FxTwitter + VxTwitter extractor
    ├── tiktok.ts           # TikWM extractor (20s timeout + 1x rate-limit retry)
    ├── instagram.ts        # Instagram Reels, /p/ carousels & /share/ resolver
    └── facebook.ts         # Facebook Reels, Videos, /share/ & fb.watch resolver
```

## Local Setup

1. Ensure **Bun** (`>= 1.4`) and **FFmpeg `>= 8`** (`ffmpeg` + `ffprobe`, needs the native `webp_anim` decoder; Docker/CI use static `9.0.2`) are installed.
2. Copy `.env.example` to `.env` and fill in `DISCORD_TOKEN` (enable **Message Content Intent** in Discord Developer Portal).
3. Install & run:

```bash
bun install
bun test
bun run test:perf
bun start
```

## CI/CD & Railway Deployment

- **CI (GitHub Actions)**: `.github/workflows/ci-cd.yml` runs on every push/PR to `main` to verify `bun run typecheck`, `bun test`, and `docker build`.
- **CD (Railway)**: Connected directly to `adhamfaraitodi/fast-gif` (`main`) using the root `Dockerfile` with `DISCORD_TOKEN` set in **Variables**. Enable **Wait for CI** in Railway Service Settings so deployments only trigger after GitHub Actions passes.

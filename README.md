# fast-gif

Discord bot (Bun + `discord.js` + FFmpeg) that passively converts **X & Embed Fixers** (`x.com`, `fixupx.com`, `cunnyx.com`, `fixvx.com`), **TikTok**, **Instagram (Posts & Reels)**, & **Facebook (Reels, Videos & Share Posts)** links — plus **user-uploaded media when tagging `@bot`** — into Favorite-able max `160px` `.gif` attachments:

- **X GIF Pass-Through (`<= 10 MB`)**: Downloads `.gif` assets directly with size & `GIF8` magic-header validation only (zero FFmpeg processing), falling back to MP4 conversion if needed.
- **Link Videos (`<= 25s` input, auto-trimmed to first `8s`)**: Accepts X, TikTok, Instagram, & Facebook videos/Reels up to `25` seconds (with `20s` timeout + 1x retry on TikTok, multi-tier InstaFix fallback on Instagram, and Facebed + `fb.watch` resolution on Facebook), auto-trims to the first `8` seconds, and encodes to a crisp max `160px`, `10 FPS` 2-pass custom-palette `.gif`.
- **Static Images -> 1-Frame GIF & Mixed-Media X Posts**: Converts static X photos, TikTok photo-carousel slides, Instagram `/p/` image/carousel posts (`?img_index=N`, `/share/p/`), and Facebook `/share/p/` photo posts into compact (`~8–18 KB`) max `160px` 1-frame `.gif` files so Discord renders the ⭐ **Add to Favorites** button (free sticker behavior). Mixed X posts containing **both images and videos/GIFs** (inside a single tweet or across a main tweet + quote tweet across `x.com`, `fixupx.com`, `cunnyx.com`, & `fixvx.com`) convert **all** eligible media items together without duplicating per-slide URLs.
- **User Media Upload (`@bot` mention, max 4 attachments, `<= 4 MB` each)**: Upload images, GIFs, WebPs, or videos with `@bot` (or reply to an existing media message with `@bot`) to convert up to **4 media attachments** concurrently:
  - **Images** -> 1-frame `160px` GIF.
  - **GIFs & WebP (static or animated, e.g. saved Discord emoji)** -> downscaled to max `160px` GIF (preserving animation & transparency).
  - **Videos (`<= 20s`)** -> auto-trimmed to `8s` `160px` GIF.
- **Custom GIF Naming & Instant Post-GIF Rename (`-rn` & `@bot <name>`)**:
  - **Before conversion**: Add `-rn kucing_joget` (or `-rn "kucing joget"`) to any supported link, or upload/reply to user media with `@bot kucing_joget`, to name the output `kucing_joget.gif` (or `kucing_joget-1.gif`, `kucing_joget-2.gif` for multi-asset posts) so it is searchable inside Discord ⭐ **Favorites**.
  - **After GIF is generated**: Reply to the bot's own GIF message with `@bot kucing_joget` — the bot streams the finished `.gif` (`~10–200 KB`, **z@ero FFmpeg/ffprobe re-encoding**) and re-uploads it as `kucing_joget.gif` while keeping the original message intact.
- **Railway RAM Guard, Graceful Shutdown & Batching**: Zero-cache `discord.js` client (`Options.cacheWithLimits`), instant `SIGTERM`/`SIGINT` gateway disconnect (`client.destroy()` to prevent duplicate replies during Railway rolling deploys), global `ffmpeg` + `ffprobe` concurrency cap (`FFMPEG_CONCURRENCY = 2`, `-threads 1`, `60s`/`20s` kill timeouts), `://` plain-chat short-circuit, `<= 10 MB` / `<= 10-file` reply batching, and deterministic temp-file cleanup.

## Sprint Changelog

| Sprint | Area | What Changed |
| :--- | :--- | :--- |
| **Sprint 1** | Core Bot & X MVP | Passive X listener, FxTwitter + VxTwitter fallback, `<= 15s` video -> `160px` `10 FPS` 2-pass custom-palette GIF, direct `.gif` pass-through (`<= 10 MB`), Dockerfile, GitHub Actions CI (`actions/checkout@v5`), and Railway CD. |
| **Sprint 2** | Auto-Trim & Multi-Asset | Raised video acceptance to `20s` with `7s` stream auto-trim (`-t` before `-i`), parallel multi-asset tweet & quote-tweet processing, and `<= 10 MB` / `<= 10-file` Discord reply batching. |
| **Sprint 3** | Multi-Platform, `@bot` Uploads, WebP & Railway Optimization | Added **TikTok** (`20s` timeout + 1x retry), **Instagram** (`/reel/`, `/p/` image & carousel posts, `?img_index=N`, `/share/`), & **Facebook** (`/share/r|v|p/`, `/reel/`, `/watch`, `fb.watch`); raised link video limit to **`25s`** (`8s` auto-trim); static image -> 1-frame `160px` GIF; **`@bot` user upload / reply** (max 4 files, `<= 4 MB` each, `<= 20s` video, **`160px` GIF + static/animated WebP downscaler**); pinned static **FFmpeg `9.0.2`** (`webp_anim`); and added global Railway RAM limiter (`max 2` FFmpeg processes, `-threads 1`). |
| **Sprint 4** | Modular Architecture, Mixed X + Embed Fixers, Zero-Cache & Graceful Shutdown | Split monolithic `src/pipeline.ts` (`928` lines) into `src/media.ts`, `src/ffmpeg.ts`, `src/extractors/{ogp,twitter,tiktok,instagram,facebook,index}.ts` + thin `src/pipeline.ts` barrel; split `tests/pipeline.test.ts` (`1,344` lines) into `tests/{media,extractors,ffmpeg}.test.ts`; updated X URL matching to **`x.com`, `fixupx.com`, `cunnyx.com`, & `fixvx.com`** (dropped legacy `twitter.com`), enabled full **mixed image + video** extraction across single tweets + **main/quote tweets** (FxTwitter + VxTwitter `qrt`/`qrtURL`, `transcode_url`/`formats` fallbacks, per-tweet URL dedup); configured **zero-cache `discord.js`** (`Options.cacheWithLimits`); added **`SIGTERM`/`SIGINT` graceful shutdown** (`client.destroy()`); routed `ffprobe` through the global `max 2` limiter (`20s` timeout); and added `://` fast-exit before URL regex matching. |
| **Sprint 5** | Custom GIF Naming & Post-Facto Stream Rename | Added upfront custom GIF naming via **`-rn <name>`** on supported links (`https://x.com/... -rn kucing_joget`) and **`@bot <name>`** on user media uploads/replies (via native `discord.js` `{ attachment, name }`, auto-numbering `<name>-1.gif`, `<name>-2.gif` for multi-asset posts), plus **zero-FFmpeg post-GIF rename** when replying `@bot <name>` to a bot GIF message (`<= 10 MB` stream + `GIF8` magic check, preserving original CDN links). |

## Performance Benchmarks (`bun run test:perf`)

Static benchmark results recorded with Bun `1.4.5` + FFmpeg `9.0.2` (`tests/performance.test.ts`):

| Benchmark | Measured Result | CI Budget |
| :--- | :--- | :--- |
| Regex non-match (`10,000` msgs) | **`1.48 ms`** (`0.148 µs`/msg) | `< 200 ms` |
| Multi-platform URL match (`10,000` msgs — X/`cunnyx`/`fixupx`/`fixvx` + TikTok + IG + FB) | **`15.22 ms`** (`1.522 µs`/msg) | `< 200 ms` |
| Custom GIF `-rn` name parse (`10,000` msgs) | **`6.35 ms`** (`0.635 µs`/msg) | `< 200 ms` |
| `processMessage` plain-chat ignore (`10,000` msgs) | **`2.54 ms`** (`0.254 µs`/msg) | `< 200 ms` |
| Static `1200x1200` JPG -> `160px` 1-frame GIF | **`61.25 ms`** (`8.0 KB`) | `< 1500 ms` (`< 50 KB`) |
| Uploaded `320x320` GIF -> `160px` downscale (`@bot` upload) | **`58.16 ms`** (`21.3 KB`) | `< 1500 ms` (`< 100 KB`) |
| Direct `1 MB` GIF pass-through / `15 MB` stream abort | **`3.99 ms`** / **`9.39 ms`** | `< 200 ms` |
| Post-GIF reply `@bot <name>` stream rename (`150 KB`, zero FFmpeg) | **`1.77 ms`** | `< 200 ms` |
| FxTwitter / Embed-Fixer extract + duration (HTTP) | **`0.30 ms`** | `< 500 ms` |
| `ffprobe` fallback (`20s` `720p` HTTP stream) | **`58.14 ms`** | `< 3000 ms` |
| Single `20s -> 8s` auto-trim (`720p@30fps` -> `160px` GIF) | **`195.80 ms`** (`108.2 KB`) | `< 8000 ms` (`< 10 MB`) |
| **4x Parallel Burst** `20s -> 8s` `720p` (FIFO max `2` procs) | **`425.85 ms`** | `< 15000 ms` |
| Bun Peak RSS / Heap Used / Post-GC Heap Delta | **`70.4 MB`** / **`9.10 MB`** / **`+0.84 MB`** | `< 256 MB` / `< 64 MB` / `< 5 MB` |
| FFmpeg Peak RSS per process (`-threads 1`, max `2` active) | **`37.6 MB`** (Win) · **`~98 MB`** (static Linux) | `< 130 MB` |
| Worst-case total RAM (Bun + `2x` concurrent FFmpeg) | **`145.7 MB`** (Win) · **`~260 MB`** (static Linux) | `< 340 MB` |

## Test Coverage (`bun run test:coverage`)

Static coverage report across **`41` tests** (`284` assertions in `5` test suites):

| File | % Funcs | % Lines |
| :--- | ---: | ---: |
| **All files** | **`96.67%`** | **`97.49%`** |
| `src/bot.ts` | `66.67%` | `98.23%` |
| `src/media.ts` | `100.00%` | `100.00%` |
| `src/ffmpeg.ts` | `100.00%` | `98.14%` |
| `src/pipeline.ts` | `100.00%` | `100.00%` |
| `src/extractors/index.ts` | `100.00%` | `100.00%` |
| `src/extractors/facebook.ts` | `100.00%` | `100.00%` |
| `src/extractors/tiktok.ts` | `100.00%` | `98.00%` |
| `src/extractors/twitter.ts` | `100.00%` | `94.87%` |
| `src/extractors/ogp.ts` | `100.00%` | `93.55%` |
| `src/extractors/instagram.ts` | `100.00%` | `92.16%` |

## Project Structure

```text
src/
├── bot.ts                  # Zero-cache Discord client, SIGTERM handler, @bot trigger & GIF naming
├── media.ts                # Constants, URL regex, GIF name sanitizer (-rn / @bot) & upload validators
├── ffmpeg.ts               # Global FIFO concurrency limiter, FFmpeg/ffprobe & GIF downloader
├── pipeline.ts             # Public barrel re-exporting media, ffmpeg & extractors
└── extractors/
    ├── index.ts            # Unified fetchMediaFromUrl host router
    ├── ogp.ts              # Shared OGP <meta> & HTTP redirect helpers (Instagram/Facebook)
    ├── twitter.ts          # FxTwitter + VxTwitter mixed-media & quote-tweet extractor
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
bun run test:coverage
bun run test:perf
bun start
```

## CI/CD & Railway Deployment

- **CI (GitHub Actions)**: `.github/workflows/ci-cd.yml` runs on every push/PR to `main` to verify `bun run typecheck`, `bun test`, and `docker build`.
- **CD (Railway)**: Connected directly to `adhamfaraitodi/fast-gif` (`main`) using the root `Dockerfile` with `DISCORD_TOKEN` set in **Variables**. Enable **Wait for CI** in Railway Service Settings so deployments only trigger after GitHub Actions passes.

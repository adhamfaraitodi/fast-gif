# fast-gif

Discord bot (Bun + `discord.js` + FFmpeg) that passively converts **X & Embed Fixers** (`x.com`, `fixupx.com`, `cunnyx.com`, `fixvx.com`), **TikTok**, **Instagram (Posts & Reels)**, & **Facebook (Reels, Videos & Share Posts)** links — plus **user-uploaded media, ⭐ Favorited GIFs, & Discord Stickers when tagging `@bot`** — into Favorite-able `.gif` attachments (default max `160px`, with optional `-s` / `-m` / `-l` / `-full` export sizes and `-square` `1:1` squeeze via `@bot`):

- **X GIF Pass-Through (`<= 10 MB`)**: Downloads `.gif` assets directly with size, `Content-Length` completeness, and strict `GIF87a`/`GIF89a` structural validation (`1..8192px` dimensions + `0x3B` trailer, zero FFmpeg processing), falling back to MP4 conversion if needed. Pasted `gif.fxtwitter.com/tweet_video/*.webp|gif` links (FxTwitter's GIF mixer, often `HTTP 530`) are rewritten to X's own `video.twimg.com/tweet_video/*.mp4`, and `<1s` X GIFs keep every frame.
- **Link Videos (`<= 25s` input, auto-trimmed to first `8s`, `<= 6 MB` output cap)**: Accepts X, TikTok, Instagram, & Facebook videos/Reels up to `25` seconds (with `20s` timeout + 1x retry on TikTok, multi-tier InstaFix/`hhinstagram` fallback on Instagram, and Facebed + `fb.watch` resolution on Facebook), auto-trims to the first `8` seconds, and encodes to a crisp default `160px` (`10 FPS` 2-pass custom-palette) `.gif`.
- **Static Images -> 1-Frame GIF & Mixed-Media X Posts**: Converts static X photos, TikTok photo-carousel slides, Instagram `/p/` image/carousel posts (`?img_index=N`, `/share/p/`), and Facebook `/share/p/` photo posts into compact (`~8–18 KB`) max `160px` 1-frame `.gif` files so Discord renders the ⭐ **Add to Favorites** button (free sticker behavior). Mixed X posts containing **both images and videos/GIFs** (inside a single tweet or across a main tweet + quote tweet across `x.com`, `fixupx.com`, `cunnyx.com`, & `fixvx.com`) convert **all** eligible media items together without duplicating per-slide URLs.
- **User Media Upload, Stickers & Favorited Embeds (`@bot` user or `@Fast GIF` role mention, max 4 items)**: Upload images, GIFs, WebPs, or videos with `@bot` — or reply `@bot` to an existing attachment, **⭐ Favorited GIF** (Discord CDN / Tenor / Klipy / Giphy), **Discord Sticker** (`PNG`, `APNG`, `GIF`), or **forwarded message** — to convert up to **4 media items** concurrently:
  - **Images & Static PNG Stickers** -> 1-frame GIF (default `160px`, or requested size / `-square` flag).
  - **GIFs, WebP (static or animated) & APNG/GIF Stickers** -> resized GIF (preserving animation & transparency; Favorited `<= 160px` Discord CDN GIFs stream directly with **zero FFmpeg** using Discord's refreshed embed URL unless `-square` is requested).
  - **Videos & Tenor/Klipy/Giphy `gifv` Embeds (`<= 20s`)** -> auto-trimmed to `8s` GIF (Tenor/Klipy remain ignored in passive chat without `@bot`).
- **Custom GIF Naming, Export Size Flags (`-s`, `-m`, `-l`, `-full`), `-square` (`1:1` Squeeze) & Post-GIF Rename (`@bot [name] [-s|-m|-l|-full] [-square]`)**:
  - **Export Size & `-square` Flags (`@bot` / `@Fast GIF` role mention only)**: Add `-s` (`160px`, default), `-m` (`256px`), `-l` (`320px`), or `-full` (original width, no downscaling), plus optional `-square` to fill/squeeze media to `1:1` (`160x160`, `256x256`, `320x320`, or `min(iw,ih)` for `-full -square`) alongside uploads, links, or replies — with or without a custom name (e.g., `@Fast GIF -s -square`, `@Fast GIF kucing imut -m -square`, or reply `@Fast GIF -square` to any post/link/sticker/Favorited GIF/bot GIF). Passive links without `@bot` stay untouched at `160px` proportional.
  - **Output File-Size & GIF Structure Hardening**: Video-derived GIFs are hardened to **`<= 6 MB`** (`MAX_VIDEO_GIF_BYTES`) and non-video outputs (images, resized GIF/WebP/APNG, direct pass-through) to **`<= 10 MB`** (`MAX_GIF_BYTES`). Every FFmpeg-encoded file (`O(1)` 26-byte header/tail check via `isValidGifFile`) and direct pass-through download (`isValidGifBytes` + `Content-Length` match) is validated for `GIF87a`/`GIF89a` header, `1..8192px` Logical Screen dimensions (`MAX_GIF_DIMENSION`), and `0x3B` GIF trailer, while empty (`0`-byte) or oversized outputs are silently skipped and immediately cleaned up.
  - **Before conversion**: Upload/reply to media or send any supported link with `@bot kucing_joget` (or `@bot kucing imut -l`) to name the output `kucing_joget.gif` / `kucing_imut.gif` (or `<name>-1.gif`, `<name>-2.gif` for multi-asset posts) so it is searchable inside Discord ⭐ **Favorites**, while passive links without `@bot` keep automatic filenames.
  - **After GIF is generated / Favorited**: Reply to a bot GIF message or a user's sent **⭐ Favorited GIF** with `@bot kucing_joget` — compact `<= 160px` Discord CDN `.gif` files stream directly (`~10–200 KB`, **zero FFmpeg/ffprobe re-encoding**) and re-upload as `kucing_joget.gif`, while `-square` or larger Favorited GIFs/Tenor `gifv` embeds/Stickers convert & rename in one step.
- **Railway RAM Guard, Graceful Shutdown & Batching**: Zero-cache `discord.js` client (`Options.cacheWithLimits`), instant `SIGTERM`/`SIGINT` gateway disconnect (`client.destroy()` to prevent duplicate replies during Railway rolling deploys), global `ffmpeg` + `ffprobe` concurrency cap (`FFMPEG_CONCURRENCY = 2`, `-threads 1`, `60s`/`20s` kill timeouts), `://` plain-chat short-circuit, `<= 10 MB` / `<= 10-file` reply batching, and deterministic temp-file cleanup.

## Sprint Changelog

| Sprint | Area | What Changed |
| :--- | :--- | :--- |
| **Sprint 1** | Core Bot & X MVP | Passive X listener, FxTwitter + VxTwitter fallback, `<= 15s` video -> `160px` `10 FPS` 2-pass custom-palette GIF, direct `.gif` pass-through (`<= 10 MB`), Dockerfile, GitHub Actions CI (`actions/checkout@v5`), and Railway CD. |
| **Sprint 2** | Auto-Trim & Multi-Asset | Raised video acceptance to `20s` with `7s` stream auto-trim (`-t` before `-i`), parallel multi-asset tweet & quote-tweet processing, and `<= 10 MB` / `<= 10-file` Discord reply batching. |
| **Sprint 3** | Multi-Platform, `@bot` Uploads, WebP & Railway Optimization | Added **TikTok** (`20s` timeout + 1x retry), **Instagram** (`/reel/`, `/p/` image & carousel posts, `?img_index=N`, `/share/`), & **Facebook** (`/share/r|v|p/`, `/reel/`, `/watch`, `fb.watch`); raised link video limit to **`25s`** (`8s` auto-trim); static image -> 1-frame `160px` GIF; **`@bot` user upload / reply** (max 4 files, `<= 4 MB` each, `<= 20s` video, **`160px` GIF + static/animated WebP downscaler**); pinned static **FFmpeg `9.0.2`** (`webp_anim`); and added global Railway RAM limiter (`max 2` FFmpeg processes, `-threads 1`). |
| **Sprint 4** | Modular Architecture, Mixed X + Embed Fixers, Zero-Cache & Graceful Shutdown | Split monolithic `src/pipeline.ts` (`928` lines) into `src/media.ts`, `src/ffmpeg.ts`, `src/extractors/{ogp,twitter,tiktok,instagram,facebook,index}.ts` + thin `src/pipeline.ts` barrel; split `tests/pipeline.test.ts` (`1,344` lines) into `tests/{media,extractors,ffmpeg}.test.ts`; updated X URL matching to **`x.com`, `fixupx.com`, `cunnyx.com`, & `fixvx.com`** (dropped legacy `twitter.com`), enabled full **mixed image + video** extraction across single tweets + **main/quote tweets** (FxTwitter + VxTwitter `qrt`/`qrtURL`, `transcode_url`/`formats` fallbacks, per-tweet URL dedup); configured **zero-cache `discord.js`** (`Options.cacheWithLimits`); added **`SIGTERM`/`SIGINT` graceful shutdown** (`client.destroy()`); routed `ffprobe` through the global `max 2` limiter (`20s` timeout); and added `://` fast-exit before URL regex matching. |
| **Sprint 5** | `@bot <name>` Custom GIF Naming, Stream Rename, ⭐ Favorites / Stickers & IG Reel Hardening | Added custom GIF naming via **`@bot <name>`** on user media uploads, links, and replies (`{ attachment, name }`, auto-numbering `<name>-1.gif`, `<name>-2.gif`), **zero-FFmpeg post-GIF stream rename** on bot GIF messages & Favorited `<= 160px` Discord CDN GIFs (using refreshed `embeds` signed URLs), `@bot` reply/tag support for **⭐ Favorited GIFs** (`> 160px` GIF/WebP & Tenor/Klipy/Giphy `gifv` embeds), **Discord Stickers** (`PNG`, `APNG`, `GIF`), **forwarded message snapshots**, and **managed `@Bot` Role mentions** (`<@&roleId>`), plus hardened Instagram Reel fallback when InstaFix redirects `/videos/{code}/1` to `.jpg` thumbnails (`hhinstagram` + `Discordbot` FFmpeg `-user_agent`). **`gif.fxtwitter.com` X GIF links** (`/tweet_video/{id}.webp|gif|mp4`, FxTwitter's GIF mixer currently `HTTP 530`) rewrite to `video.twimg.com/tweet_video/{id}.mp4`; replying `@bot [name]` to an X/TikTok/IG/FB link message now converts it; `<1s` clips keep all native frames (`resizeGif`) and `resizeGif` caps input at `8s`. |
| **Sprint 6** | `@bot` Export Size Flags (`-s`, `-m`, `-l`, `-full`) & `6 MB` Video Output Hardening | Added `@bot` / managed role mention export size flags (`parseGifCommand`, `GIF_SIZE_PRESETS`): **`-s`** (`160px`, default), **`-m`** (`256px`), **`-l`** (`320px`), and **`-full`** (original width without downscaling) across uploads, links, and replies (combinable with custom names like `@Fast GIF kucing imut -l`, preserving hyphenated names and leaving passive links untouched at `160px`); parameterized `convertToGif`, `convertImageToGif`, and `resizeGif` with optional `maxWidth: number | null`; bypassed X GIF direct pass-through when explicit `-s`/`-m`/`-l` resize is requested; and added post-encode output byte hardening (**`<= 6 MB`** `MAX_VIDEO_GIF_BYTES` for video assets, **`<= 10 MB`** `MAX_GIF_BYTES` for non-video assets, silent skip + immediate temp-file cleanup when exceeded). |
| **Sprint 7** | `@bot -square` (`1:1` Fill-to-Fit Squeeze) Flag | Added **`-square`** flag to `parseGifCommand` (combinable with `-s` `160x160`, `-m` `256x256`, `-l` `320x320`, `-full` `min(iw,ih) x min(iw,ih)`, and custom names; defaults to `160x160` on bare `@bot -square` and ignored on passive links); parameterized `convertToGif`, `convertImageToGif`, and `resizeGif` with `square = false`; and bypassed zero-FFmpeg direct GIF pass-through when `-square` is requested on X GIFs, Favorited `<= 160px` Discord CDN GIFs, or replies to bot GIF messages so non-square GIFs re-encode cleanly to `1:1`. |
| **Sprint 8** | Optimized & Hardened GIF Structure Integrity | Added `O(1)` RAM (`26`-byte header/tail slice) structural GIF verification (`isValidGifBytes`, `isValidGifFile`) enforcing exact **`GIF87a`/`GIF89a`** signatures, **`1..8192px`** Logical Screen dimensions (`MAX_GIF_DIMENSION` aligned with Discord Media Proxy/Lilliput limits), and **`0x3B` GIF trailer** (allowing trailing NUL padding) on both FFmpeg outputs (`runFfmpeg`) and direct GIF downloads (`downloadDirectGif`), plus **`Content-Length` completeness** checks on pass-through streams and **`0`-byte output rejection** in `acceptOutputWithinLimit` so truncated, empty, or malformed GIFs never reach Discord CDN. |

## Performance Benchmarks (`bun run test:perf`)

Static benchmark results recorded with Bun `1.4.5` + FFmpeg `9.1` (`tests/performance.test.ts`):

| Benchmark | Measured Result | CI Budget |
| :--- | :--- | :--- |
| Regex non-match (`10,000` msgs) | **`2.10 ms`** (`0.210 µs`/msg) | `< 200 ms` |
| Multi-platform URL match (`10,000` msgs — X/`cunnyx`/`fixupx`/`fixvx` + TikTok + IG + FB) | **`20.71 ms`** (`2.071 µs`/msg) | `< 200 ms` |
| Custom GIF `@bot` name + size flag parse (`10,000` msgs) | **`13.42 ms`** (`1.342 µs`/msg) | `< 200 ms` |
| `processMessage` plain-chat ignore (`10,000` msgs) | **`3.14 ms`** (`0.314 µs`/msg) | `< 200 ms` |
| Static `1200x1200` JPG -> `160px` 1-frame GIF | **`68.97 ms`** (`8.0 KB`) | `< 1500 ms` (`< 50 KB`) |
| Uploaded `320x320` GIF -> `160px` downscale (`@bot` upload) | **`72.18 ms`** (`21.3 KB`) | `< 1500 ms` (`< 100 KB`) |
| Direct `1 MB` GIF pass-through / `15 MB` stream abort | **`4.03 ms`** / **`46.38 ms`** | `< 200 ms` |
| Post-GIF reply `@bot <name>` stream rename (`150 KB`, zero FFmpeg) | **`2.61 ms`** | `< 200 ms` |
| FxTwitter / Embed-Fixer extract + duration (HTTP) | **`0.71 ms`** | `< 500 ms` |
| `ffprobe` fallback (`20s` `720p` HTTP stream) | **`69.29 ms`** | `< 3000 ms` |
| Single `20s -> 8s` auto-trim (`720p@30fps` -> `160px` `-s` GIF) | **`285.45 ms`** (`110.0 KB`) | `< 8000 ms` (`< 6 MB`) |
| Single `20s -> 8s` auto-trim (`720p@30fps` -> `320px` `-l` GIF) | **`345.00 ms`** (`275.3 KB`) | `< 8000 ms` (`< 6 MB`) |
| **4x Parallel Burst** `20s -> 8s` `720p` (FIFO max `2` procs) | **`793.49 ms`** | `< 15000 ms` |
| Bun Peak RSS / Heap Used / Post-GC Heap Delta | **`66.5 MB`** / **`11.16 MB`** / **`+0.29 MB`** | `< 256 MB` / `< 64 MB` / `< 5 MB` |
| FFmpeg Peak RSS per process (`-threads 1`, max `2` active) | **`44.9 MB`** (Win) · **`~98 MB`** (static Linux) | `< 130 MB` |
| Worst-case total RAM (Bun + `2x` concurrent FFmpeg) | **`156.3 MB`** (Win) · **`~260 MB`** (static Linux) | `< 340 MB` |

## Test Coverage (`bun run test:coverage`)

Static coverage report across **`58` tests** (`421` assertions in `7` test suites):

| File | % Funcs | % Lines |
| :--- | ---: | ---: |
| **All files** | **`97.00%`** | **`97.19%`** |
| `src/bot.ts` | `70.00%` | `98.55%` |
| `src/media.ts` | `100.00%` | `96.65%` |
| `src/ffmpeg.ts` | `100.00%` | `97.19%` |
| `src/pipeline.ts` | `100.00%` | `100.00%` |
| `src/extractors/index.ts` | `100.00%` | `100.00%` |
| `src/extractors/facebook.ts` | `100.00%` | `100.00%` |
| `src/extractors/tiktok.ts` | `100.00%` | `98.00%` |
| `src/extractors/twitter.ts` | `100.00%` | `94.87%` |
| `src/extractors/ogp.ts` | `100.00%` | `93.75%` |
| `src/extractors/instagram.ts` | `100.00%` | `92.92%` |

## Project Structure

```text
src/
├── bot.ts                  # Zero-cache Discord client, SIGTERM handler, @bot/role trigger, size/-square flags & 0-byte/6 MB guards
├── media.ts                # Constants (incl. MAX_GIF_DIMENSION), URL regex, @bot command parser & media validators
├── ffmpeg.ts               # Global FIFO concurrency limiter, FFmpeg/ffprobe, O(1) GIF structure validator & direct downloader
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

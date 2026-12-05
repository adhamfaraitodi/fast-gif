# fast-gif

Discord bot (Bun + `discord.js` + FFmpeg) that passively converts **Twitter/X** & **TikTok** links — plus **user-uploaded media when tagging `@bot`** — into Favorite-able max `160px` `.gif` attachments:

- **Twitter GIF Pass-Through (`<= 10 MB`)**: Downloads `.gif` assets directly with size & `GIF8` magic-header validation only (zero FFmpeg processing), falling back to MP4 conversion if needed.
- **Link Videos (`<= 25s` input, auto-trimmed to first `8s`)**: Accepts Twitter/X & TikTok videos up to `25` seconds (with `20s` timeout + automatic 1x rate-limit retry on TikTok), auto-trims to the first `8` seconds, and encodes to a crisp max `160px`, `10 FPS` 2-pass custom-palette `.gif`.
- **Static Images -> 1-Frame GIF**: Converts static Twitter/X photos and TikTok photo-carousel slides into compact (`~8 KB`) max `160px` 1-frame `.gif` files so Discord renders the ⭐ **Add to Favorites** button (free sticker behavior).
- **User Media Upload (`@bot` mention, max 4 attachments, `<= 4 MB` each)**: Upload images, GIFs, or videos with `@bot` (or reply to an existing media message with `@bot`) to convert up to **4 media attachments** concurrently:
  - **Images** -> 1-frame `160px` GIF.
  - **GIFs & WebP (static or animated, e.g. saved Discord emoji)** -> downscaled to max `160px` GIF (preserving animation & transparency).
  - **Videos (`<= 20s`)** -> auto-trimmed to `8s` `160px` GIF.
- **Parallel Multi-Asset Processing**: Processes attachments concurrently, splits replies into `<= 10 MB` / `<= 10-file` batches, and cleans up all temporary files.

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

# fast-gif

Discord bot (Bun + `discord.js` + FFmpeg) that passively detects **Twitter/X**, **TikTok**, **Tenor**, and **Klipy** links and replies with Favorite-able `.gif` attachments:

- **Direct GIF Pass-Through (`<= 10 MB`)**: Downloads `.gif` assets from Twitter/X (`gif.fxtwitter.com`), Tenor (`tenor.com` / `media*.tenor.com`), and Klipy (`klipy.com` / `static*.klipy.com`) directly with size & `GIF8` magic-header validation only (zero FFmpeg processing), falling back to MP4 conversion if needed.
- **Videos (`<= 25s` input, auto-trimmed to first `8s`)**: Accepts Twitter/X & TikTok videos up to `25` seconds, auto-trims to the first `8` seconds, and encodes to a crisp max `160px`, `10 FPS` 2-pass custom-palette `.gif`.
- **Static Images -> 1-Frame GIF**: Converts static Twitter/X photos and TikTok photo-carousel slides into compact (`~8 KB`) max `160px` 1-frame `.gif` files so Discord renders the ⭐ **Add to Favorites** button (free sticker behavior).
- **Parallel Multi-Asset Processing**: Extracts all attachments in a post, processes them concurrently, splits replies into `<= 10 MB` / `<= 10-file` batches, and cleans up all temporary files.

## Local Setup

1. Ensure **Bun** (`>= 1.4`) and **FFmpeg** (`ffmpeg` + `ffprobe`) are installed.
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

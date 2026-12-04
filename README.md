# fast-gif

Discord bot (Bun + `discord.js` + FxTwitter/VxTwitter API + FFmpeg) that passively detects Twitter/X links:
- **Twitter GIFs**: Downloads `.gif` assets directly via `gif.fxtwitter.com` with file-size validation only (`<= 10 MB`, zero FFmpeg processing), falling back to FFmpeg if upstream is unavailable.
- **Twitter Videos (`<= 20s` input, auto-trimmed to first `7s`)**: Accepts videos up to `20` seconds, auto-trims to the first `7` seconds, and converts to a crisp max `160px`, `10 FPS` 2-pass custom-palette `.gif`.
- **Multi-Asset Posts**: Extracts all video/GIF attachments in a post, processes them in parallel, batches replies under Discord's `10 MB` cap, and cleans up all temporary files.

## Local Setup

1. Ensure **Bun** (`>= 1.4`) and **FFmpeg** (`ffmpeg` + `ffprobe`) are installed.
2. Copy `.env.example` to `.env` and fill in `DISCORD_TOKEN` (enable **Message Content Intent** in Discord Developer Portal).
3. Install & run:

```bash
bun install
bun test
bun start
```

## CI/CD & Railway Deployment

- **CI (GitHub Actions)**: `.github/workflows/ci-cd.yml` runs on every push/PR to `main` to verify `bun run typecheck`, `bun test`, and `docker build`.
- **CD (Railway)**: Connected directly to `adhamfaraitodi/fast-gif` (`main`) using the root `Dockerfile` with `DISCORD_TOKEN` set in **Variables**. Enable **Wait for CI** in Railway Service Settings so deployments only trigger after GitHub Actions passes.

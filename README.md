# fast-gif

Discord bot (Bun + `discord.js` + FxTwitter/VxTwitter API + FFmpeg) that passively detects Twitter/X links, checks if video duration is `<= 7s`, converts it to a `256px` 10 FPS `.gif`, replies with the attachment, and cleans up temporary files.

## Local Setup

1. Ensure **Bun** (`>= 1.4`) and **FFmpeg** (`ffmpeg` + `ffprobe`) are installed.
2. Copy `.env.example` to `.env` and fill in `DISCORD_TOKEN` (enable **Message Content Intent** in Discord Developer Portal).
3. Install & run:

```bash
bun install
bun test
bun start
```

## CI/CD & Render Deployment

1. On Render (**Create a new Service** -> **New Web Service**):
   - Connect `adhamfaraitodi/fast-gif` (`main` branch).
   - **Language / Runtime**: `Docker`.
   - **Instance Type**: `Free`.
   - **Environment Variables**: set `DISCORD_TOKEN` (no extra media server needed).
2. Gate deploys on GitHub Actions (`.github/workflows/ci-cd.yml`):
   - **Option A (Zero-secret)**: In Render Web Service **Settings** -> set **Auto-Deploy** to **After CI checks pass**.
   - **Option B (Deploy Hook)**: Set Render **Auto-Deploy** to **Off**, copy the **Deploy Hook** URL from Render **Settings**, and add it to GitHub repo **Settings -> Secrets and variables -> Actions** as `RENDER_DEPLOY_HOOK_URL`.

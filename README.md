# fast-gif

Discord bot (Bun + `discord.js` + Cobalt API + FFmpeg) that passively detects Twitter/X links, checks if video duration is `<= 7s`, converts it to a `256px` 10 FPS `.gif`, replies with the attachment, and cleans up temporary files.

## Local Setup

1. Ensure **Bun** (`>= 1.4`) and **FFmpeg** (`ffmpeg` + `ffprobe`) are installed.
2. Copy `.env.example` to `.env` and fill in `DISCORD_TOKEN` (enable **Message Content Intent** in Discord Developer Portal).
3. Install & run:

```bash
bun install
bun test
bun start
```

## Deploy to Render (Docker)

1. Push repository to GitHub.
2. Create a **Web Service** on Render -> Runtime: **Docker**.
3. Set `DISCORD_TOKEN` (and optional `COBALT_API_URL` / `COBALT_API_KEY`) in Environment Variables.

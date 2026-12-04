# Discord Bot: Twitter Video to GIF Converter
**Target**: Personal Discord Group
**Goal**: Automatically detect Twitter/X video links, check if duration is <= 7s, convert to 256px GIF, and send back to chat with minimal latency and resource usage.

## 1. Tech Stack
*   **Runtime**: [Bun](https://bun.sh/) - Chosen for extreme speed, low memory footprint, and built-in testing (`bun test`).
*   **Library**: `discord.js` - For connecting to Discord's WebSocket Gateway to passively listen to messages.
*   **Media Extractor**: Cobalt API (`api.cobalt.tools`) - Free, fast API to bypass Twitter's auth and grab direct `.mp4` streams.
*   **Media Processing**: `ffmpeg` (and `ffprobe`) - Industry standard for fast, lightweight media conversion.
*   **Deployment**: Render (Free Tier) via Docker.

## 2. System Needs
To run this pipeline, the host system requires:
*   **Bun** installed (for local development).
*   **FFmpeg** installed (specifically `ffmpeg` and `ffprobe` binaries accessible in the system PATH).
*   **Discord Bot Token** with the `Message Content Intent` enabled in the Discord Developer Portal.
*   **Docker** (for deployment, to package Bun and FFmpeg together).

## 3. Build & Deployment Flow
1.  **Local Dev**: Code in TypeScript using Bun. Test using `bun test`.
2.  **Containerization**: Create a `Dockerfile` using the official `oven/bun` image, adding a step to `apt-get install -y ffmpeg`.
3.  **Version Control**: Push the code and Dockerfile to a GitHub repository.
4.  **Deploy to Render**:
    *   Create a new "Web Service" on Render.
    *   Connect your GitHub repository.
    *   Choose "Docker" as the runtime environment.
    *   Set the `DISCORD_TOKEN` in the Environment Variables tab.
    *   Deploy on the Free Instance type.

## 4. Sprint 1 (MVP) Focus
**Objective:** Get the happy-path working end-to-end as quickly as possible.

*   **Task 1: Setup & Connect**
    *   Initialize project (`bun init`).
    *   Connect bot to Discord and log "Ready!".
*   **Task 2: Passive Listener & Regex**
    *   Listen to `messageCreate`.
    *   Extract URLs matching `x.com/` or `twitter.com/`. Ignore other messages instantly to save resources.
*   **Task 3: The Pipeline**
    *   Send URL to Cobalt API -> get direct MP4 URL.
    *   Run `$ ffprobe` on the URL -> get duration.
    *   If `duration <= 7`, run `$ ffmpeg` to convert MP4 to GIF (Scale: 256px width, 10 FPS).
    *   Save output to a temporary `/tmp/` file.
*   **Task 4: Delivery & Cleanup**
    *   Upload the temporary GIF to Discord as an attachment.
    *   Delete the temporary file to prevent memory/storage leaks.

## 5. Test Needs (Using `bun:test`)
Since this is Sprint 1, testing will focus on the internal logic rather than Discord API mocking.

*   **Regex Extraction Test**: Ensure the regex correctly isolates the Twitter URL even if the user sends it with other text (e.g., "Check this out! https://x.com/... lol").
*   **Duration Validation Test**: A unit test ensuring the logic correctly accepts `6.5` and rejects `7.1`.
*   **FFmpeg Execution Test**: Pass a tiny, known local MP4 file into the converter function and assert that a `.gif` file is successfully generated at the expected temporary path.
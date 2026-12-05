FROM oven/bun:latest

# Static FFmpeg 9.0.2 (same as local dev) — native animated WebP (webp_anim) decoder
COPY --from=mwader/static-ffmpeg:9.0.2-1 /ffmpeg /ffprobe /usr/local/bin/

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && ffmpeg -hide_banner -decoders | grep -q webp_anim

WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

COPY index.ts tsconfig.json ./
COPY src ./src

USER bun

CMD ["bun", "run", "index.ts"]

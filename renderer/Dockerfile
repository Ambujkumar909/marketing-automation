# Relay's renderer: draws pictures with Skia (@napi-rs/canvas) and makes uploaded videos ready with FFmpeg. No browser.
# Build from the repository root (docker compose does): docker build -f renderer/Dockerfile .
FROM mwader/static-ffmpeg:8.0.1@sha256:252705ff88532fa338e7065c21792756552f8fe7c212f84bc503d3c340689594 AS ffmpeg

FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS deps
WORKDIR /app/renderer
COPY renderer/package.json renderer/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f
COPY --from=ffmpeg /ffmpeg /ffprobe /usr/local/bin/
ENV NODE_ENV=production PORT=8091
WORKDIR /app/renderer
COPY --from=deps /app/renderer/node_modules ./node_modules
COPY renderer/package.json ./
COPY renderer/src ./src
# The two small files it shares with the app.
COPY src/modules/creative/templates.mjs src/modules/creative/wire.mjs /app/src/modules/creative/
USER node
EXPOSE 8091
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD ["node", "-e", "fetch('http://127.0.0.1:8091/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "src/server.mjs"]

# Relay v2: one process serves the web app, the API and the background workers.
# Base images are pinned by digest so a rebuild never pulls something different.
FROM cloudflare/cloudflared@sha256:1984c699f48667554b8249e4f4953bf3d217ec20a9f6974a3770fb79712087e4 AS tunnel

FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f
# cloudflared opens a short-lived public link so Instagram can fetch an image when Relay runs without HTTPS.
COPY --from=tunnel /usr/local/bin/cloudflared /usr/local/bin/cloudflared
ENV NODE_ENV=production CONTAINER=1 PORT=4180 RELAY_CONFIG=/run/secrets/relay_config
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json Lucide-LICENSE Manrope-LICENSE ./
COPY src ./src
COPY web ./web
COPY scripts ./scripts
# Files stay root-owned; the runtime user can read but never modify the code.
USER node
EXPOSE 4180
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "process.loadEnvFile(process.env.RELAY_CONFIG);require('http').get({host:'127.0.0.1',port:4180,path:'/health',headers:{host:new URL(process.env.PUBLIC_URL).host}},r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"]
CMD ["node", "src/server.mjs"]

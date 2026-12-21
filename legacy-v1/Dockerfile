FROM cloudflare/cloudflared@sha256:1984c699f48667554b8249e4f4953bf3d217ec20a9f6974a3770fb79712087e4 AS tunnel
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f
COPY --from=tunnel /usr/local/bin/cloudflared /usr/local/bin/cloudflared
WORKDIR /opt/relay
RUN mkdir -p /data && chown node:node /data && chmod 700 /data
COPY contract.mjs server.mjs *-LICENSE ./
COPY frontend ./frontend
COPY modules ./modules
USER node
ENV NODE_ENV=production CONTAINER=1 DB_FILE=/data/studio.sqlite PORT=4173
EXPOSE 4173
HEALTHCHECK --interval=30s --start-period=3s --timeout=5s --retries=3 CMD ["node","-e","fetch('http://127.0.0.1:4173/health').then(r=>process.exit(r.ok?0:1))"]
CMD ["node","server.mjs"]

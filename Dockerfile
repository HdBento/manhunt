# ── Manhunt — image de production (web + API + Socket.IO + SQLite) ──
FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production PORT=3000 DATA_DIR=/data
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/* \
    && groupadd -r manhunt && useradd -r -g manhunt -m manhunt \
    && mkdir -p /data /data/uploads && chown -R manhunt:manhunt /data /app
COPY --from=build --chown=manhunt:manhunt /app/node_modules ./node_modules
COPY --from=build --chown=manhunt:manhunt /app/server ./server
COPY --from=build --chown=manhunt:manhunt /app/dist ./dist
COPY --from=build --chown=manhunt:manhunt /app/release ./release
COPY --from=build --chown=manhunt:manhunt /app/package.json ./package.json
USER manhunt
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/index.js"]

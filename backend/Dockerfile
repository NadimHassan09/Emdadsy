# EMDAD WMS backend (NestJS + Prisma). Build context: repository root.

# ---------- build ----------
FROM node:22-bookworm-slim AS build
WORKDIR /app

# openssl: Prisma engines. python3/make/g++: fallback if a native module has no prebuilt binary.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates python3 make g++ \
 && rm -rf /var/lib/apt/lists/*

# Chromium comes from the OS package in the runtime image, so skip Puppeteer's download.
ENV PUPPETEER_SKIP_DOWNLOAD=true

COPY backend/package.json backend/package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY backend/ ./
RUN npx prisma generate \
 && npm run build \
 && test -f dist/src/main.js \
 && test -f dist/prisma/seed.js

# ---------- runtime ----------
FROM node:22-bookworm-slim AS runtime
WORKDIR /app

# chromium: PDF rendering. postgresql-client-16: pg_dump/pg_restore for the backup module
# (Debian bookworm ships 15, so it comes from the PostgreSQL apt repository).
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl gnupg openssl \
 && install -d /usr/share/postgresql-common/pgdg \
 && curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc \
      -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc \
 && echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" \
      > /etc/apt/sources.list.d/pgdg.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends \
      chromium fonts-liberation fonts-noto-core postgresql-client-16 tini \
 && apt-get purge -y curl gnupg && apt-get autoremove -y \
 && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production \
    PORT=3000 \
    PUPPETEER_SKIP_DOWNLOAD=true \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium \
    BACKUP_PG_DUMP_PATH=/usr/lib/postgresql/16/bin/pg_dump \
    BACKUP_PG_RESTORE_PATH=/usr/lib/postgresql/16/bin/pg_restore \
    BACKUP_STORAGE_PATH=/app/backups

# node_modules keeps dev dependencies: the Prisma CLI (`prisma migrate deploy`) is one.
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/prisma ./prisma
# AI assistant manual and system map (read at run time by the assistant).
COPY --from=build --chown=node:node /app/assets ./assets
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --chown=node:node backend/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

# Uploads (documents, media, archives) and backups are written under /app/storage
# (process.cwd()/storage). Compose mounts a volume here.
RUN chmod +x /usr/local/bin/docker-entrypoint.sh \
 && mkdir -p /app/storage /app/backups \
 && chown -R node:node /app/storage /app/backups

USER node
EXPOSE 3000

HEALTHCHECK --interval=10s --timeout=5s --start-period=60s --retries=6 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/ops/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["tini", "--", "docker-entrypoint.sh"]
CMD ["node", "dist/src/main.js"]

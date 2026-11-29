#!/bin/sh
# Runs before the backend starts in its container.
set -eu

# Local defaults so `docker compose up` works with no backend/.env.
# They apply ONLY outside production; a production-mode container without real
# secrets fails startup validation instead of running with these.
if [ "${NODE_ENV:-production}" != "production" ]; then
  : "${JWT_SECRET:=local-docker-only-jwt-secret-not-for-servers}"
  : "${CLIENT_JWT_SECRET:=local-docker-only-client-jwt-secret-not-for-servers}"
  export JWT_SECRET CLIENT_JWT_SECRET
fi

# The compose setup has no Redis container; the app falls back to the database without it.
: "${REDIS_ENABLED:=false}"
export REDIS_ENABLED

echo "[entrypoint] Applying database migrations newer than the database (prisma migrate deploy)..."
npx --no-install prisma migrate deploy

if [ "${SEED_DEMO_DATA:-false}" = "true" ]; then
  if [ "${NODE_ENV:-production}" = "production" ]; then
    echo "[entrypoint] Refusing SEED_DEMO_DATA=true with NODE_ENV=production (never seed staging or production)." >&2
    exit 1
  fi
  echo "[entrypoint] Loading local demo data (idempotent upserts)..."
  node dist/prisma/seed.js
fi

exec "$@"

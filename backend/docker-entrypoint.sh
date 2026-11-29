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
  # Demo data goes ONLY into a brand-new database (no users yet). A database that already has
  # users (used locally, or restored from a backup) is never touched: the demo user ids could
  # belong to other accounts there, and its data is not ours to overwrite.
  # psql does not accept Prisma's ?schema= parameter, so drop the query string.
  user_count=$(psql "${DATABASE_URL%%\?*}" -Atqc 'SELECT count(*) FROM users' 2>/dev/null || echo "unknown")
  if [ "$user_count" = "0" ]; then
    echo "[entrypoint] New database (no users): loading local demo data..."
    # A failed demo seed must never stop the application from starting.
    node dist/prisma/seed.js || echo "[entrypoint] WARNING: demo data could not be loaded; starting anyway." >&2
  else
    echo "[entrypoint] Database already has users ($user_count): skipping demo data."
  fi
fi

exec "$@"

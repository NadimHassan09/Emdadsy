#!/usr/bin/env bash
# Browser user flows: builds the four Docker images, starts the whole application on a fresh
# demo-seeded database, and runs the Playwright flow tests (frontend/e2e/flows) against it in a
# real Chromium, through both portals, exactly as a user clicks. Used by the "Browser user flows"
# job in ci.yml; also runs on a developer machine with Docker:
#
#   bash .github/scripts/e2e-flows.sh
#
# It uses its own project name and ports and deletes its throwaway data afterwards. It refuses to run
# against the demo project (emdad-demo), whose data must be kept.

set -euo pipefail

export COMPOSE_PROJECT_NAME="${E2E_PROJECT_NAME:-emdad-e2e}"
export IMAGE_TAG="${IMAGE_TAG:-e2e}"
export BACKEND_PORT="${E2E_BACKEND_PORT:-23000}"
export ADMIN_PORT="${E2E_ADMIN_PORT:-28080}"
export CLIENT_PORT="${E2E_CLIENT_PORT:-28081}"
export NODE_ENV=development
export SEED_DEMO_DATA=true
# FIN-0212: the flows test settlements, which exist only while the switch is on.
export FINANCE_SETTLEMENTS_ENABLED=true
# Test-only settings for this throwaway stack (Milestone 6: the Fatih webhook test secret).
export COMPOSE_PATH_SEPARATOR=:
export COMPOSE_FILE="docker-compose.yml:.github/scripts/docker-compose.e2e.yml"
E2E_FATIH_WEBHOOK_SECRET=e2e-fatih-webhook-test-secret

case "$COMPOSE_PROJECT_NAME" in
  emdad-demo|emdad|emdad-staging|emdad-prod)
    echo "Refusing to run against compose project '$COMPOSE_PROJECT_NAME': this script deletes its data." >&2
    exit 2 ;;
esac

cd "$(dirname "$0")/../.."

cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then
    echo "::group::Container status and logs (failure)"
    docker compose ps -a || true
    docker compose logs --no-color --tail=300 backend || true
    echo "::endgroup::"
  fi
  if [ "${E2E_KEEP_STACK:-0}" != 1 ]; then
    # Throwaway project: deleting its volumes is intended here (never on emdad-demo or a server).
    docker compose down -v --remove-orphans >/dev/null 2>&1 || true
  fi
  exit "$status"
}
trap cleanup EXIT

if [ "${E2E_SKIP_BUILD:-0}" != 1 ]; then
  echo "== Build the images"
  for svc in db backend admin client; do docker compose build "$svc"; done
fi

echo "== Start the application (fresh database, demo seed)"
docker compose up -d --wait --wait-timeout 600

for i in $(seq 1 60); do
  if curl -fsS --max-time 5 "http://127.0.0.1:${BACKEND_PORT}/api/ops/health/ready" >/dev/null; then break; fi
  sleep 2
done
curl -fsS --max-time 5 "http://127.0.0.1:${BACKEND_PORT}/api/ops/health/ready" >/dev/null

echo "== Browser user flows (Playwright)"
# Playwright runs in its official image (the browser and its system libraries, pinned to the
# @playwright/test version in package-lock.json), so the result does not depend on the runner's OS.
# Windows Git Bash (local runs): MSYS rewrites container paths such as "/w" and the "-v a:/w"
# pair, so turn its path conversion off for the docker call and pass the host folder in Windows
# form ("pwd -W"). On Linux CI "pwd -W" fails, plain "pwd" is used, and MSYS_NO_PATHCONV is ignored.
HOST_DIR="$(pwd -W 2>/dev/null || pwd)"
PW_VERSION=$(node -p "require('./frontend/package-lock.json').packages['node_modules/@playwright/test'].version")
flows() { # flows <playwright config>
  MSYS_NO_PATHCONV=1 docker run --rm --network host --ipc=host \
    -v "${HOST_DIR}/frontend:/w" -w /w \
    -e CI="${CI:-}" -e M16_SHOTS="${M16_SHOTS:-}" \
    -e ADMIN_URL="http://127.0.0.1:${ADMIN_PORT}" -e CLIENT_URL="http://127.0.0.1:${CLIENT_PORT}" \
    -e FATIH_WEBHOOK_SECRET="${E2E_FATIH_WEBHOOK_SECRET}" \
    "mcr.microsoft.com/playwright:v${PW_VERSION}-noble" \
    npx playwright test -c "$1"
}
sql() { docker compose exec -T db sh -c 'psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" '"$1"; }

# First everything as it is today, with new orders in dollars.
if [ "${E2E_LIRA_ONLY:-0}" != 1 ]; then flows playwright.flows.config.ts; fi

echo "== The same application with new orders in lira, at 120 for one dollar (J3)"
# The rate is stored as the old pound: 100 old for 1 new.
sql "-q" <<'SQL'
INSERT INTO shipping_fx_settings (id, mode, manual_rate) VALUES ('default', 'manual', 12000)
  ON CONFLICT (id) DO UPDATE SET mode = 'manual', manual_rate = 12000;
UPDATE money_settings SET order_currency = 'SYP_NEW' WHERE id = 'default';
SQL
flows playwright.lira.config.ts

echo "== The daily check of the lira, after both passes (J4): every line must say 0"
report="$(sql "-At -F' | '" < ops/server/lib/lira-check.sql)"
echo "$report"
echo "$report" | awk -F' [|] ' '$1 + 0 >= 1 && $1 + 0 <= 10 { seen++; if ($2 != "0") bad = 1 } END { exit (bad || seen != 10) }' \
  || { echo "The lira check found something that is not right."; exit 1; }

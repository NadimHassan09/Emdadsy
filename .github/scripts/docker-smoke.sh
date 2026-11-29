#!/usr/bin/env bash
# Builds the four Docker images and starts the whole application, then checks that it works
# the way the servers use it. Used by the "Docker" job in ci.yml; also runs on a developer
# machine with Docker (it uses its own project name and ports, and deletes its data afterwards).
#
#   bash .github/scripts/docker-smoke.sh
#
# Part 1, local defaults: a fresh database is built from the production schema snapshot,
#   migrations run, demo data is seeded; the portals, the API proxy, logins, websockets,
#   PDF rendering (Chromium) and the backup tools are checked.
# Part 2, server mode (NODE_ENV=production, no seed, real-looking secrets): the backend restarts
#   on the existing database, which is exactly what a deploy does.

set -euo pipefail

export COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-emdad-ci}"
export IMAGE_TAG="${IMAGE_TAG:-ci}"
export BACKEND_PORT="${BACKEND_PORT:-13000}"
export ADMIN_PORT="${ADMIN_PORT:-18080}"
export CLIENT_PORT="${CLIENT_PORT:-18081}"

API="http://127.0.0.1:${BACKEND_PORT}"
ADMIN="http://127.0.0.1:${ADMIN_PORT}"
CLIENT="http://127.0.0.1:${CLIENT_PORT}"

cd "$(dirname "$0")/../.."
BACKEND_ENV_CREATED=0

cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then
    echo "::group::Container status and logs (failure)"
    docker compose ps -a || true
    docker compose logs --no-color --tail=200 || true
    echo "::endgroup::"
  fi
  # Throwaway project: deleting its volumes is intended here (never do this on a server).
  docker compose down -v --remove-orphans >/dev/null 2>&1 || true
  if [ "$BACKEND_ENV_CREATED" = 1 ]; then rm -f backend/.env; fi
  exit "$status"
}
trap cleanup EXIT

pass() { echo "PASS  $*"; }
fail() { echo "FAIL  $*" >&2; exit 1; }

# expect_status <expected-code> <description> <curl args...>
expect_status() {
  local want="$1" what="$2"; shift 2
  local got
  got=$(curl -sS -o /tmp/smoke-body -w '%{http_code}' --max-time 30 "$@") || got="curl-error"
  if [ "$got" = "$want" ]; then pass "$what ($got)"; else
    echo "--- response body:"; head -c 600 /tmp/smoke-body 2>/dev/null || true; echo
    fail "$what: expected HTTP $want, got $got"
  fi
}

login_check() {
  local what="$1" url="$2" email="$3"; shift 3
  local got
  got=$(curl -sS -o /tmp/smoke-body -w '%{http_code}' --max-time 30 -X POST "$url" \
    -H 'Content-Type: application/json' "$@" \
    --data "{\"email\":\"${email}\",\"password\":\"demo123\"}") || got="curl-error"
  case "$got" in
    200|201) pass "$what ($got)" ;;
    *) echo "--- response body:"; head -c 600 /tmp/smoke-body || true; echo; fail "$what: HTTP $got" ;;
  esac
}

if [ -e backend/.env ]; then
  fail "backend/.env exists; this check needs the built-in local defaults (move the file away first)"
fi

echo "== Compose file"
docker compose config -q
pass "docker compose config"

echo "== Build the images one at a time (as the server does)"
for svc in db backend admin client; do
  docker compose build "$svc"
done
pass "all four images built"

echo "== Part 1: local defaults (fresh database from the snapshot, migrations, demo seed)"
docker compose up -d --wait --wait-timeout 600
pass "all containers healthy"

expect_status 200 "backend ready"                 "$API/api/ops/health/ready"
expect_status 200 "admin portal page"             "$ADMIN/"
expect_status 200 "client portal page"            "$CLIENT/"
expect_status 200 "admin SPA route falls back to index.html" "$ADMIN/inventory/some/deep/link"
expect_status 200 "API through the admin container"  "$ADMIN/api/ops/health/live"
expect_status 200 "API through the client container" "$CLIENT/api/ops/health/live"
curl -sS --max-time 10 "$ADMIN/" | grep -q 'id="root"' || fail "admin page has no app root"
curl -sS --max-time 10 "$CLIENT/" | grep -q 'id="root"' || fail "client page has no app root"
pass "both portals serve the built app"

login_check "admin login through the admin container"  "$ADMIN/api/auth/login"         superadmin@emdad.example
login_check "client login through the client container" "$CLIENT/api/client/auth/login" client@acme.example

# Socket.IO handshake (polling transport) through the web container's /socket.io/ proxy.
body=$(curl -sS --max-time 15 "$ADMIN/socket.io/?EIO=4&transport=polling") || body=""
case "$body" in
  0\{*) pass "Socket.IO handshake through the admin container" ;;
  *) echo "--- body: ${body:0:300}"; fail "Socket.IO handshake" ;;
esac

uid=$(docker compose exec -T backend id -u)
[ "$uid" != "0" ] || fail "backend runs as root"
pass "backend runs as uid $uid"

docker compose exec -T backend sh -c 'test -x "$PUPPETEER_EXECUTABLE_PATH"' || fail "Chromium missing"
docker compose exec -T backend node -e '
  const puppeteer = require("puppeteer");
  (async () => {
    const browser = await puppeteer.launch({ headless: true, executablePath: process.env.PUPPETEER_EXECUTABLE_PATH,
      args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--font-render-hinting=none"] });
    const page = await browser.newPage();
    await page.setContent("<html><body><h1>EMDAD</h1><p dir=\"rtl\">مستودع</p></body></html>");
    const pdf = await page.pdf({ format: "A4" });
    await browser.close();
    if (pdf.length < 1000) throw new Error("PDF too small: " + pdf.length);
    console.log("PDF bytes:", pdf.length);
  })().catch((e) => { console.error(e); process.exit(1); });
' || fail "Chromium could not render a PDF inside the backend container"
pass "Chromium renders a PDF (Arabic text included) as the app user"

docker compose exec -T backend sh -c '"$BACKUP_PG_DUMP_PATH" --version | grep -q " 16\." && "$BACKUP_PG_RESTORE_PATH" --version | grep -q " 16\."' \
  || fail "pg_dump/pg_restore 16 missing in the backend image"
pass "backup tools (pg_dump/pg_restore 16) present"

docker compose exec -T backend sh -c 'touch /app/storage/.write-test && rm /app/storage/.write-test && touch /app/backups/.write-test && rm /app/backups/.write-test' \
  || fail "backend cannot write to its storage or backups volume"
pass "storage and backups volumes writable by the app user"

echo "== Part 2: server mode on the existing database (what every deploy does)"
BACKEND_ENV_CREATED=1
cat > backend/.env <<'EOF'
JWT_SECRET=ci-only-jwt-secret-0123456789abcdef
JWT_REFRESH_SECRET=ci-only-jwt-refresh-secret-0123456789
CLIENT_JWT_SECRET=ci-only-client-jwt-secret-0123456789
CORS_ORIGINS=https://admin.ci.test,https://client.ci.test
CLIENT_PORTAL_ORIGIN=https://client.ci.test
FACTORY_RESET_ENABLED=false
EOF

if NODE_ENV=production SEED_DEMO_DATA=true docker compose run --rm --no-deps backend true >/tmp/smoke-seed.log 2>&1; then
  cat /tmp/smoke-seed.log; fail "backend accepted SEED_DEMO_DATA=true with NODE_ENV=production"
fi
grep -q "Refusing SEED_DEMO_DATA" /tmp/smoke-seed.log || { cat /tmp/smoke-seed.log; fail "seed refusal message missing"; }
pass "production mode refuses to seed demo data"

# The deploy's migration step: a one-off container that runs `prisma migrate deploy` and exits.
NODE_ENV=production SEED_DEMO_DATA=false docker compose run --rm --no-deps backend true
pass "one-off migration container (deploy step) succeeds on an existing database"

NODE_ENV=production SEED_DEMO_DATA=false docker compose up -d --no-build --wait --wait-timeout 300 backend
pass "backend restarted in production mode"

expect_status 200 "backend ready (production mode)" "$API/api/ops/health/ready"
login_check "admin login in production mode (behind https proxy)" "$ADMIN/api/auth/login" superadmin@emdad.example \
  -H 'X-Forwarded-Proto: https' -H 'Origin: https://admin.ci.test'
grep -qi '^set-cookie' <(curl -sS -D - -o /dev/null --max-time 30 -X POST "$ADMIN/api/auth/login" \
  -H 'Content-Type: application/json' -H 'X-Forwarded-Proto: https' -H 'Origin: https://admin.ci.test' \
  --data '{"email":"superadmin@emdad.example","password":"demo123"}') && pass "login sets a cookie in production mode" \
  || echo "NOTE  no Set-Cookie header on login (token may be returned in the body only)"

echo
echo "Docker smoke test passed."

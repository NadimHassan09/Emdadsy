#!/usr/bin/env bash
# /usr/local/lib/emdad/emdad-release.sh : shared functions for emdad-staging and emdad-prod.
# Installed from ops/server/lib by ops/server/install.sh. Sourced, never run.
#
# The calling command sets, before sourcing:
#   PROJECT BASE RELEASES SHARED CURRENT BACKUPS LOG PUBLIC_HOSTS
#   KEEP_RELEASES KEEP_BACKUPS MIN_AVAILABLE_MB MIN_FREE_DISK_GB

ARTIFACTS=/var/www/emdad-artifacts      # commit archives staging received (+ .sha256, .approved)
RELEASE_LOCK=/run/lock/emdad-release.lock   # one lock for every staging and production change
NGINX_EMDAD=/etc/nginx/emdad              # maintenance snippets (see install.sh)
EMDAD_SHARE=/usr/local/share/emdad        # closed.html, closed.json, Nginx templates

export DOCKER_BUILDKIT=1 COMPOSE_ANSI=never COMPOSE_PROGRESS=plain BUILDKIT_PROGRESS=plain

ts()     { date -u +%Y-%m-%dT%H:%M:%SZ; }
say()    { echo "[$(ts)] $*"; }
warn()   { echo "[$(ts)] WARNING: $*" >&2; }
die()    { echo "[$(ts)] ERROR: $*" >&2; exit 1; }
record() { echo "$(ts) $*" >> "$LOG"; }
is_sha() { [[ "${1:-}" =~ ^[0-9a-f]{40}$ ]]; }

# docker compose for one release directory, always this instance's project.
dc() { local dir="$1"; shift; docker compose -p "$PROJECT" --project-directory "$dir" -f "$dir/docker-compose.yml" "$@"; }

envval() { # envval <file> <KEY> : last value of KEY in an env file (quotes removed)
  [ -f "$1" ] || return 0
  sed -n "s/^[[:space:]]*$2[[:space:]]*=[[:space:]]*//p" "$1" | tail -n1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/"
}

current_release() { [ -L "$CURRENT" ] && readlink -f "$CURRENT" || true; }
port() { envval "$1/.env" "$2"; }

lock() { # one change at a time across staging and production
  exec 9>"$RELEASE_LOCK"
  if ! flock -w "${LOCK_WAIT:-1800}" 9; then die "another staging or production change is still running (lock $RELEASE_LOCK)"; fi
}

check_resources() {
  local avail swap free_gb
  avail=$(awk '/^MemAvailable:/ {print int($2/1024)}' /proc/meminfo)
  swap=$(awk '/^SwapFree:/ {print int($2/1024)}' /proc/meminfo)
  free_gb=$(df -BG --output=avail /var/lib/docker "$BASE" | awk 'NR>1 {gsub("G",""); print $1}' | sort -n | head -n1)
  say "resources: ${avail} MB RAM available, ${swap} MB swap free, ${free_gb} GB disk free"
  [ $((avail + swap)) -ge "$MIN_AVAILABLE_MB" ] || die "not enough memory to build safely (need ${MIN_AVAILABLE_MB} MB); production shares this server"
  [ "$free_gb" -ge "$MIN_FREE_DISK_GB" ] || die "not enough disk space (need ${MIN_FREE_DISK_GB} GB)"
}

# Settings every server instance must have. Extra required backend keys can be passed as arguments.
check_shared() {
  local f k
  for f in compose.env backend.env frontend.env client-frontend.env; do
    [ -f "$SHARED/$f" ] || die "missing $SHARED/$f"
  done
  [ "$(envval "$SHARED/compose.env" NODE_ENV)" = production ] || die "compose.env must set NODE_ENV=production"
  [ "$(envval "$SHARED/compose.env" SEED_DEMO_DATA)" = false ] || die "compose.env must set SEED_DEMO_DATA=false (never seed a server)"
  [ "$(envval "$SHARED/compose.env" MIGRATE_ON_START)" = false ] || die "compose.env must set MIGRATE_ON_START=false (migrations run only in the release step, after its backup)"
  [ "$(envval "$SHARED/compose.env" COMPOSE_PROJECT_NAME)" = "$PROJECT" ] || die "compose.env must set COMPOSE_PROJECT_NAME=$PROJECT"
  if grep -Eq '^[[:space:]]*(DATABASE_URL|NODE_ENV|PORT|PUPPETEER_EXECUTABLE_PATH|DOCUMENT_STORAGE_DIR|MEDIA_STORAGE_DIR|BACKUP_STORAGE_PATH)[[:space:]]*=' "$SHARED/backend.env"; then
    die "backend.env must not set DATABASE_URL, NODE_ENV, PORT, PUPPETEER_EXECUTABLE_PATH or storage paths (the containers set them)"
  fi
  for k in "$@"; do
    [ -n "$(envval "$SHARED/backend.env" "$k")" ] || die "backend.env must set $k"
  done
}

# Writes the per-release settings next to an unpacked release.
write_release_env() { # write_release_env <dir> <sha>
  local dir="$1" sha="$2"
  { cat "$SHARED/compose.env"; echo; echo "IMAGE_TAG=${sha:0:12}"; } > "$dir/.env"
  chmod 600 "$dir/.env"
  ln -sfn "$SHARED/backend.env" "$dir/backend/.env"
  install -m 644 "$SHARED/frontend.env" "$dir/frontend/.env"
  install -m 644 "$SHARED/client-frontend.env" "$dir/client-frontend/.env"
  dc "$dir" config -q || die "docker compose configuration is invalid for $dir"
}

build_images() { # build_images <dir> : one image at a time, low priority; running containers untouched
  local dir="$1" svc
  for svc in db backend admin client; do
    say "building $svc image"
    nice -n 10 ionice -c3 docker compose -p "$PROJECT" --project-directory "$dir" -f "$dir/docker-compose.yml" build "$svc" || return 1
  done
}

# ---------------------------------------------------------------- commit archives
artifact() { echo "$ARTIFACTS/$1.tar.gz"; }

# Reads a `git archive --format=tar.gz <sha>` from stdin and keeps it with its checksum.
store_artifact() { # store_artifact <sha>
  local sha="$1" tmp id
  mkdir -p "$ARTIFACTS"; chmod 750 "$ARTIFACTS"
  tmp="$ARTIFACTS/.incoming-$sha.tar.gz"
  cat > "$tmp"
  [ -s "$tmp" ] || { rm -f "$tmp"; die "the commit archive is empty"; }
  tar -tzf "$tmp" docker-compose.yml >/dev/null 2>&1 || { rm -f "$tmp"; die "the archive is not a readable tar.gz with docker-compose.yml"; }
  # git archive writes the commit id into the archive: it must be the commit we were told.
  if command -v git >/dev/null 2>&1; then
    id=$(gzip -dc "$tmp" | git get-tar-commit-id 2>/dev/null || true)
    [ -z "$id" ] || [ "$id" = "$sha" ] || { rm -f "$tmp"; die "the archive is commit $id, not $sha"; }
  fi
  mv -f "$tmp" "$(artifact "$sha")"
  (cd "$ARTIFACTS" && sha256sum "$sha.tar.gz" > "$sha.sha256")
  chmod 640 "$(artifact "$sha")" "$ARTIFACTS/$sha.sha256"
}

verify_artifact() { # verify_artifact <sha>
  [ -f "$(artifact "$1")" ] || die "no archive for $1 in $ARTIFACTS (staging keeps the archive of every commit it deployed)"
  (cd "$ARTIFACTS" && sha256sum --quiet -c "$1.sha256") || die "the archive of $1 does not match its checksum"
}

unpack_release() { # unpack_release <sha> : $RELEASES/<sha> from the kept archive
  local sha="$1" dir="$RELEASES/$1" incoming="$RELEASES/.incoming-$1"
  [ -d "$dir" ] && return 0
  rm -rf "$incoming"; mkdir -p "$incoming"
  tar -xzf "$(artifact "$sha")" -C "$incoming" || { rm -rf "$incoming"; die "could not unpack the archive of $sha"; }
  mv "$incoming" "$dir"
}

prune_artifacts() { # keeps the newest 10, every approved one of the last 5, and whatever production runs
  local keep live f sha
  live=$(basename "$(readlink -f /var/www/emdad-prod/current 2>/dev/null || echo none)")
  keep=$( { ls -1t "$ARTIFACTS"/*.tar.gz 2>/dev/null | head -n 10;
            ls -1t "$ARTIFACTS"/*.approved 2>/dev/null | head -n 5 | sed 's/\.approved$/.tar.gz/'; } | sort -u || true)
  for f in "$ARTIFACTS"/*.tar.gz; do
    [ -e "$f" ] || continue
    sha=$(basename "$f" .tar.gz)
    [ "$sha" = "$live" ] && continue
    grep -qx "$f" <<<"$keep" && continue
    rm -f "$f" "$ARTIFACTS/$sha.sha256" "$ARTIFACTS/$sha.approved"
  done
}

# ---------------------------------------------------------------- database
db_user() { port "$1" POSTGRES_USER; }
db_name() { port "$1" POSTGRES_DB; }
db_running() { [ -n "$(dc "$1" ps --status running -q db 2>/dev/null)" ]; }

# psql inside the instance's db container. psql_in <dir> <database> [psql args...] (SQL on stdin or -c)
psql_in() {
  local dir="$1" db="$2"; shift 2
  dc "$dir" exec -T db psql -v ON_ERROR_STOP=1 -X -qAt -U "$(db_user "$dir")" -d "$db" "$@"
}

# Rows of orders and settlements in the new Syrian pound. Columns that this database does not have yet count as
# nothing. Carrier costs are left out: some were already stored in lira before EMDAD's own orders were.
lira_rows() { # lira_rows <release dir>
  psql_in "$1" "$(db_name "$1")" <<'SQL'
SELECT coalesce(sum((xpath('/row/n/text()',
         query_to_xml(format('SELECT count(*) AS n FROM %I WHERE currency = ''SYP_NEW''', table_name), false, true, '')))[1]::text::bigint), 0)
  FROM information_schema.columns
 WHERE table_schema = current_schema() AND column_name = 'currency'
   AND table_name IN ('oms_orders', 'outbound_orders', 'inbound_orders', 'cod_records', 'billing_cycles',
                      'settlement_lines', 'order_edit_corrections');
SQL
}

# The daily check of the lira: eleven counts that must be 0 (lib/lira-check.sql). It only reads. With a copy of the
# database from before a release it also compares the dollar rows, which is only right before people work again.
lira_check() { # lira_check <release dir> [copy of the database]
  local sql="$1/ops/server/lib/lira-check.sql"
  [ -f "$sql" ] || { echo "the release $(basename "$1") has no lira check" >&2; return 1; }
  if [ -n "${2:-}" ]; then psql_in "$1" "$(db_name "$1")" -F ' | ' -v before="$2" < "$sql"
  else psql_in "$1" "$(db_name "$1")" -F ' | ' < "$sql"; fi
}

LIRA_MIGRATION=20270301120000_new_syrian_lira
# An older program without the lira migration would read 3,000 lira as 3,000 dollars.
refuse_if_lira() { # refuse_if_lira <live release dir> <older release dir>
  local n
  [ -d "$1/backend/prisma/migrations/$LIRA_MIGRATION" ] || return 0
  [ ! -d "$2/backend/prisma/migrations/$LIRA_MIGRATION" ] || return 0
  n=$(lira_rows "$1") && [[ "$n" =~ ^[0-9]+$ ]] || die "could not count the rows in the new Syrian pound, so nothing was changed"
  [ "$n" = 0 ] && return 0
  die "$n rows in the new Syrian pound exist, and $(basename "$2") would read them as dollars. Nothing was changed.
  Switch new orders to dollars (admin portal) and repair with a new release."
}

backup_database() { # backup_database <release dir> <label> -> prints the dump path (nothing if no database yet)
  local dir="$1" label="$2" out
  db_running "$dir" || return 0
  mkdir -p "$BACKUPS"; chmod 700 "$BACKUPS"
  out="$BACKUPS/pre-${label}-$(date -u +%Y%m%dT%H%M%SZ).dump"
  dc "$dir" exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$out.partial" || { rm -f "$out.partial"; return 1; }
  [ -s "$out.partial" ] || { rm -f "$out.partial"; echo "database backup is empty" >&2; return 1; }
  dc "$dir" exec -T db pg_restore --list < "$out.partial" > /dev/null || { rm -f "$out.partial"; echo "database backup cannot be read back" >&2; return 1; }
  mv "$out.partial" "$out"; chmod 600 "$out"
  echo "$out"
}

# Applies migrations with the release's backend image in a one-off container.
# MIGRATE_ON_START=true here only: the long-running containers never migrate on servers.
migrate_release() { # migrate_release <dir>
  dc "$1" run --rm --no-deps -T -e MIGRATE_ON_START=true backend true
}

applied_migrations() { # applied_migrations <dir> : count of applied migrations
  psql_in "$1" "$(db_name "$1")" -c "SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL"
}

# Table and column list, and the exact row count of every table: what "no record was lost" is checked against.
SNAPSHOT_SQL=$(cat <<'SQL'
SELECT 'col '||table_name||'.'||column_name FROM information_schema.columns WHERE table_schema='public';
DO $$ DECLARE r record; n bigint; BEGIN
  CREATE TEMP TABLE _emdad_counts(t text, n bigint);
  FOR r IN SELECT tablename FROM pg_tables WHERE schemaname='public' LOOP
    EXECUTE format('SELECT count(*) FROM public.%I', r.tablename) INTO n;
    INSERT INTO _emdad_counts VALUES (r.tablename, n);
  END LOOP; END $$;
SELECT 'rows '||t||' '||n FROM _emdad_counts;
SQL
)

# data_check <before> <after> [allow_decrease] : fails when a table or column disappeared or a table lost rows.
# _prisma_migrations is ignored. Prints what changed.
data_check() {
  local before="$1" after="$2" allow="${3:-}" bad=0 line
  while read -r line; do
    [ -z "$line" ] && continue
    echo "  MISSING after migrating: ${line#* }"; bad=1
  done < <(comm -23 <(grep '^col ' "$before" | sort) <(grep '^col ' "$after" | sort))
  while read -r t b a; do
    [ "$t" = _prisma_migrations ] && continue
    if [ "$a" = NEW ]; then echo "  MISSING table after migrating: $t"; bad=1; continue; fi
    if [ "$b" = NEW ]; then echo "  new table $t"; continue; fi
    if [ "$a" -lt "$b" ]; then
      echo "  FEWER ROWS: $t $b -> $a"
      [ "$allow" = allow-row-decrease ] || bad=1
    elif [ "$a" -ne "$b" ]; then
      echo "  rows changed: $t $b -> $a"
    fi
  done < <(join -a1 -a2 -e NEW -o 0,1.2,2.2 \
             <(sed -n 's/^rows //p' "$before" | sort) <(sed -n 's/^rows //p' "$after" | sort))
  return $bad
}

# ---------------------------------------------------------------- health
# health_check <dir> [bypass token] : backend, both web containers, and the public hosts through host Nginx.
health_check() {
  local dir="$1" token="${2:-}" bp ap cp host code i cookie=()
  bp=$(port "$dir" BACKEND_PORT); ap=$(port "$dir" ADMIN_PORT); cp=$(port "$dir" CLIENT_PORT)
  # While the site is closed, the public hosts are checked through this window's bypass cookie.
  [ -n "$token" ] || token=$(cat "$(BYPASS_FILE)" 2>/dev/null || true)
  [ -n "$token" ] && cookie=(-b "emdad_bypass=$token")
  for i in $(seq 1 30); do
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "http://127.0.0.1:${bp}/api/ops/health/ready" || true)
    [ "$code" = 200 ] && break
    sleep 5
  done
  [ "$code" = 200 ] || { say "backend not ready (HTTP $code)"; return 1; }
  say "backend ready on 127.0.0.1:${bp}"
  for p in "$ap" "$cp"; do
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "http://127.0.0.1:${p}/" || true)
    [ "$code" = 200 ] || { say "web container on port ${p}: HTTP $code"; return 1; }
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "http://127.0.0.1:${p}/api/ops/health/live" || true)
    [ "$code" = 200 ] || { say "API through web container on port ${p}: HTTP $code"; return 1; }
  done
  say "admin (127.0.0.1:${ap}) and client (127.0.0.1:${cp}) serve the app and reach the API"
  for host in $PUBLIC_HOSTS; do
    code=$(curl -sk -o /dev/null -w '%{http_code}' --max-time 10 "${cookie[@]}" --resolve "${host}:443:127.0.0.1" "https://${host}/api/ops/health/live" || true)
    [ "$code" = 200 ] || { say "https://${host} through host Nginx: HTTP $code"; return 1; }
  done
  [ -z "$PUBLIC_HOSTS" ] || say "public hosts answer through host Nginx: $PUBLIC_HOSTS"
}

prune_releases() {
  local live keep=() d tag img all
  live=$(current_release)
  mapfile -t all < <(ls -1dt "$RELEASES"/*/ 2>/dev/null | sed 's:/$::')
  for d in "${all[@]}"; do
    if [ "$d" = "$live" ]; then keep+=("$d"); continue; fi
    if [ -f "$d/.ok" ] && [ "${#keep[@]}" -lt "$KEEP_RELEASES" ]; then keep+=("$d"); fi
    # A prepared release that has not been published yet stays until it is published or replaced.
    if [ -f "$d/.prepared" ] && [ ! -f "$d/.ok" ]; then keep+=("$d"); fi
  done
  for d in "${all[@]}"; do
    if ! printf '%s\n' "${keep[@]}" | grep -qx "$d"; then
      tag=$(port "$d" IMAGE_TAG 2>/dev/null || true)
      say "removing old release $(basename "$d") and its images"
      if [ -n "$tag" ] && ! grep -qx "IMAGE_TAG=$tag" "${keep[@]/%//.env}" 2>/dev/null; then
        for img in db backend admin client; do docker image rm "${PROJECT}-${img}:${tag}" >/dev/null 2>&1 || true; done
      fi
      rm -rf "$d"
    fi
  done
  ls -1t "$BACKUPS"/pre-*.dump 2>/dev/null | tail -n +$((KEEP_BACKUPS + 1)) | xargs -r rm -f || true
  docker image prune -f >/dev/null 2>&1 || true
  docker builder prune -f --keep-storage 8GB >/dev/null 2>&1 || true
}

# ---------------------------------------------------------------- maintenance (host Nginx)
# Each public server block of the instance includes $NGINX_EMDAD/<project>-maintenance.conf (install.sh),
# which serves /maintenance.json and includes the gate file. The gate is empty while open; while closed
# it answers every request with the closed page (HTML) or a JSON 503 (API), except for a browser that
# opened the one-time bypass link of this window.
# Files Nginx serves (www-data must read them, so not under the root-only shared/ folder).
MAINT_DIR() { echo "/var/www/emdad-maintenance/$PROJECT"; }
BYPASS_FILE() { echo "$SHARED/maintenance-bypass"; }   # this window's token (root only)
GATE() { echo "$NGINX_EMDAD/$PROJECT-gate.conf"; }

maintenance_installed() { [ -f "$NGINX_EMDAD/$PROJECT-maintenance.conf" ] && [ -f "$(GATE)" ]; }

write_notice() { # write_notice <json>
  local d; d=$(MAINT_DIR); mkdir -p "$d"; chmod 755 "$d"
  printf '%s\n' "$1" > "$d/notice.json.new" && chmod 644 "$d/notice.json.new" && mv -f "$d/notice.json.new" "$d/notice.json"
}

notice_none() { write_notice '{"state":"none"}'; }

notice_scheduled() { # notice_scheduled <starts-at epoch> <expected minutes>
  write_notice "{\"state\":\"scheduled\",\"startsAt\":\"$(date -u -d "@$1" +%Y-%m-%dT%H:%M:%SZ)\",\"expectedMinutes\":$2}"
}

reload_nginx() { nginx -t -q && systemctl reload nginx; }

# Writes the gate and reloads Nginx; puts the previous gate back if Nginx refuses the new one.
set_gate() { # set_gate <content>
  local gate; gate=$(GATE)
  cp -f "$gate" "$gate.prev" 2>/dev/null || : > "$gate.prev"
  printf '%s\n' "$1" > "$gate.new" && mv -f "$gate.new" "$gate"
  if ! reload_nginx; then
    mv -f "$gate.prev" "$gate"; reload_nginx || true
    return 1
  fi
  rm -f "$gate.prev"
}

close_site() { # close_site -> prints the bypass token
  local token
  maintenance_installed || { warn "maintenance snippet not installed for $PROJECT: nothing to close at Nginx"; echo none; return 0; }
  token=$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')
  set_gate "# CLOSED $(ts) by emdad release command. Remove with: $(basename "$0") maintenance open
set \$emdad_closed 1;
if (\$uri = /maintenance.json) { set \$emdad_closed 0; }
if (\$uri = /__emdad/open-$token) { set \$emdad_closed 0; }
if (\$cookie_emdad_bypass = \"$token\") { set \$emdad_closed 0; }
if (\$emdad_closed) { return 503; }
location = /__emdad/open-$token {
    add_header Set-Cookie \"emdad_bypass=$token; Path=/; Max-Age=7200; Secure; HttpOnly; SameSite=Lax\" always;
    add_header Cache-Control \"no-store\" always;
    return 302 /;
}" || { echo "Nginx refused the closed gate" >&2; return 1; }
  echo "$token" > "$(BYPASS_FILE)"; chmod 600 "$(BYPASS_FILE)"
  write_notice '{"state":"closed"}'
  echo "$token"
}

open_site() {
  maintenance_installed || { notice_none; return 0; }
  set_gate "# open" || return 1
  rm -f "$(BYPASS_FILE)"
  notice_none
}

site_closed() { maintenance_installed && grep -q '^# CLOSED' "$(GATE)"; }

bypass_links() { # prints the private links that skip the closed page
  local token host; token=$(cat "$(BYPASS_FILE)" 2>/dev/null || true)
  [ -n "$token" ] || return 0
  for host in $PUBLIC_HOSTS; do echo "  https://$host/__emdad/open-$token"; done
}

maintenance_cmd() { # maintenance notice <in-minutes> <expected-minutes> | close | open | status
  case "${1:-status}" in
    notice) [[ "${2:-}" =~ ^[0-9]+$ && "${3:-}" =~ ^[0-9]+$ ]] || die "usage: maintenance notice <minutes until closing> <expected minutes closed>"
            notice_scheduled $(( $(date +%s) + $2 * 60 )) "$3"; say "notice written: $(cat "$(MAINT_DIR)/notice.json")" ;;
    clear)  notice_none; say "notice cleared" ;;
    close)  lock; close_site >/dev/null || die "could not close"; record "MAINTENANCE close"; say "closed. Private links that skip the closed page:"; bypass_links ;;
    open)   lock; open_site || die "could not open"; record "MAINTENANCE open"; say "open" ;;
    status) if site_closed; then echo "closed"; bypass_links; else echo "open"; fi
            echo "notice: $(cat "$(MAINT_DIR)/notice.json" 2>/dev/null || echo none)" ;;
    *) die "usage: maintenance notice <in> <expected> | clear | close | open | status" ;;
  esac
}

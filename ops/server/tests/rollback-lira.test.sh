#!/usr/bin/env bash
# Tests for the lira guard of `emdad-prod rollback`: once orders in the new Syrian pound exist, the older
# program must not start on the same database, because it would read 3,000 lira as 3,000 dollars.
# Run: bash ops/server/tests/rollback-lira.test.sh
# With a database too (the count itself): LIRA_TEST_PSQL="psql <url>" bash ops/server/tests/rollback-lira.test.sh
set -uo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd)
LOG=/dev/null
# shellcheck source=../lib/emdad-release.sh
. "$HERE/lib/emdad-release.sh"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
fails=0
report() { # report <name> <problem or "">
  if [ -n "$2" ]; then echo "FAIL $1: $2"; fails=$((fails + 1)); else echo "ok   $1"; fi
}

# The real rollback() of emdad-prod, with the server around it replaced.
eval "$(sed -n '/^rollback() {/,/^}/p' "$HERE/emdad-prod")"
RELEASES="$T/releases"; CURRENT="$T/current"; PROJECT=test
lock() { :; }
site_closed() { false; }
health_check() { true; }
record() { :; }
current_release() { echo "$RELEASES/new"; }
db_name() { echo wms; }
dc() { echo "dc $*" >> "$T/did"; }
psql_in() { [ "$ROWS" != broken ] && echo "$ROWS"; }
ln() { :; }; mv() { :; }

release() { # release <name> <with|without> : one release folder, with or without the lira migration
  mkdir -p "$RELEASES/$1/backend/prisma/migrations/20270101000000_older"
  [ "$2" = without ] || mkdir -p "$RELEASES/$1/backend/prisma/migrations/20270301120000_new_syrian_lira"
  touch "$RELEASES/$1/.ok"
}
check() { # check <name> <live> <previous> <rows> <allowed|refused> [text] [rollback argument]
  local out rc problem=""
  rm -rf "$RELEASES"; : > "$T/did"
  release old "$3"; release new "$2"
  out=$(ROWS="$4" rollback "${7:-}" 2>&1 </dev/null); rc=$?
  if [ "$5" = allowed ]; then
    { [ $rc = 0 ] && grep -q "old up -d" "$T/did"; } || problem="not started (exit $rc): $out"
  else
    { [ $rc != 0 ] && [ ! -s "$T/did" ] && [ -f "$RELEASES/new/.ok" ]; } || problem="not refused cleanly (exit $rc): $out"
  fi
  [ -z "${6:-}" ] || grep -qF -- "$6" <<<"$out" || problem="$problem no \"$6\" in: $out"
  report "$1" "$problem"
}
check "L1 lira orders and an older program without lira: refused, nothing touched" with without 3 refused "3 rows in the new Syrian pound"
check "L2 the refusal says what to do" with without 3 refused "Switch new orders to dollars"
check "L3 no lira order yet: allowed" with without 0 allowed
check "L4 the older program knows lira: allowed" with with 3 allowed
check "L5 today, before any lira release: allowed without asking the database" without without broken allowed
check "L6 the count cannot be read: refused" with without broken refused "could not count"
check "L7 --with-database is never stopped by this guard (it stops later: no copy here)" with without broken refused "no database copy" --with-database

# The count itself, on PostgreSQL, in a schema of its own.
if [ -n "${LIRA_TEST_PSQL:-}" ]; then
  S=lira_guard_test
  sql() { $LIRA_TEST_PSQL -v ON_ERROR_STOP=1 -X -qAt "$@"; }
  psql_in() { # like the real one: SQL from -c, or from stdin (psql ignores stdin when it gets a -c)
    shift 2
    if [ $# -gt 0 ]; then sql -c "SET search_path TO $S" "$@"; else { echo "SET search_path TO $S;"; cat; } | sql; fi
  }
  count_is() { local n; n=$(lira_rows any 2>&1); report "$1" "$([ "$n" = "$2" ] || echo "counted '$n', expected $2")"; }
  sql -c "DROP SCHEMA IF EXISTS $S CASCADE" -c "CREATE SCHEMA $S" 2>/dev/null
  psql_in . . -c "CREATE TABLE oms_orders (currency text); CREATE TABLE cod_records (currency text); CREATE TABLE inbound_orders (id int);
    CREATE TABLE shipments (currency text); INSERT INTO shipments VALUES ('SYP_NEW'); INSERT INTO oms_orders VALUES ('USD'), (NULL);"
  count_is "L8 columns that do not exist yet, dollars and carrier costs count as nothing" 0
  psql_in . . -c "INSERT INTO oms_orders VALUES ('SYP_NEW'), ('SYP_NEW'); INSERT INTO cod_records VALUES ('SYP_NEW');
    ALTER TABLE inbound_orders ADD COLUMN currency text; INSERT INTO inbound_orders VALUES (1, 'SYP_NEW');"
  count_is "L9 orders, COD and inbound orders in lira are counted" 4
  sql -c "DROP SCHEMA $S CASCADE" 2>/dev/null
fi

[ "$fails" = 0 ] && echo "all rollback-lira tests passed" || { echo "$fails failed"; exit 1; }

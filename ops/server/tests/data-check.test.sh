#!/usr/bin/env bash
# Tests for data_check (lib/emdad-release.sh): the check that decides whether a migration lost records.
# Run: bash ops/server/tests/data-check.test.sh
set -uo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd)
LOG=/dev/null
# shellcheck source=../lib/emdad-release.sh
. "$HERE/lib/emdad-release.sh"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
fails=0
check() { # check <name> <expected exit> <expected text or ""> ; uses $T/before $T/after
  local out rc
  out=$(data_check "$T/before" "$T/after" "${ALLOW:-}"); rc=$?
  if [ "$rc" != "$2" ] || { [ -n "$3" ] && ! grep -qF "$3" <<<"$out"; }; then
    echo "FAIL $1 (exit $rc, expected $2)"; echo "$out" | sed 's/^/    /'; fails=$((fails + 1))
  else echo "ok   $1"; fi
}
base() { printf 'col orders.id\ncol orders.status\nrows orders 10\nrows _prisma_migrations 5\n'; }

base > "$T/before"; { base; printf 'col fees.id\nrows fees 0\n'; } | sed 's/_prisma_migrations 5/_prisma_migrations 9/' > "$T/after"
check "D1 a new table and new migrations pass" 0 "new table fees"

base > "$T/before"; base | sed 's/orders 10/orders 12/' > "$T/after"
check "D2 more rows pass and are reported" 0 "rows changed: orders 10 -> 12"

base > "$T/before"; base | sed 's/orders 10/orders 9/' > "$T/after"
check "D3 fewer rows fail" 1 "FEWER ROWS: orders 10 -> 9"
ALLOW=allow-row-decrease check "D4 fewer rows pass only with --allow-row-decrease" 0 "FEWER ROWS"

base > "$T/before"; base | grep -v 'orders.status' > "$T/after"
check "D5 a missing column fails" 1 "MISSING after migrating: orders.status"

{ base; printf 'col old.id\nrows old 3\n'; } > "$T/before"; base > "$T/after"
check "D6 a missing table fails" 1 "MISSING table after migrating: old"

[ "$fails" = 0 ] && echo "all data_check tests passed" || { echo "$fails failed"; exit 1; }

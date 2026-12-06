#!/usr/bin/env bash
# Tests for the update notice the release commands write (lib/emdad-release.sh). Both portals read this
# file as /maintenance.json and show the countdown banner from it, so its shape is a contract: the same
# strings are pinned in shared/design-system-next tests (frontend/src/components/maintenance-banner.unit.spec.tsx).
# Run: bash ops/server/tests/notice.test.sh
set -uo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd)
LOG=/dev/null
PROJECT=emdad-test
# shellcheck source=../lib/emdad-release.sh
. "$HERE/lib/emdad-release.sh"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
MAINT_DIR() { echo "$T/maint"; }   # never /var/www in a test
fails=0
expect() { # expect <name> <expected file content>
  local got; got=$(cat "$T/maint/notice.json" 2>/dev/null || echo MISSING)
  if [ "$got" = "$2" ]; then echo "ok   $1"; else echo "FAIL $1"; echo "    expected: $2"; echo "    got:      $got"; fails=$((fails + 1)); fi
}

starts=$(date -u -d "2026-12-06T12:30:00Z" +%s)
notice_scheduled "$starts" 15
expect "N1 a scheduled update: UTC start time and the expected minutes closed" \
  '{"state":"scheduled","startsAt":"2026-12-06T12:30:00Z","expectedMinutes":15}'

notice_none
expect "N2 no update: state none" '{"state":"none"}'

perm=$(stat -c %a "$T/maint/notice.json")
if [ "$perm" = 644 ]; then echo "ok   N3 the notice is readable by Nginx (644)"; else echo "FAIL N3 mode $perm"; fails=$((fails + 1)); fi

# The countdown command: minutes from now.
before=$(date +%s)
maintenance_cmd notice 10 20 >/dev/null 2>&1
at=$(sed -n 's/.*"startsAt":"\([^"]*\)".*/\1/p' "$T/maint/notice.json")
diff=$(( $(date -u -d "$at" +%s) - before ))
if [ "$diff" -ge 599 ] && [ "$diff" -le 601 ] && grep -qF '"expectedMinutes":20}' "$T/maint/notice.json"; then
  echo "ok   N4 'maintenance notice 10 20' starts the countdown 10 minutes from now, 20 minutes closed"
else echo "FAIL N4 starts in ${diff}s: $(cat "$T/maint/notice.json")"; fails=$((fails + 1)); fi

maintenance_cmd clear >/dev/null 2>&1
expect "N5 'maintenance clear' removes the banner" '{"state":"none"}'

# Closing writes the closed state (needs Nginx, so checked in the source).
if grep -qF "write_notice '{\"state\":\"closed\"}'" "$HERE/lib/emdad-release.sh"; then
  echo "ok   N6 closing the site writes state closed"
else echo "FAIL N6 close_site does not write {\"state\":\"closed\"}"; fails=$((fails + 1)); fi

[ "$fails" = 0 ] && echo "all notice tests passed" || { echo "$fails failed"; exit 1; }

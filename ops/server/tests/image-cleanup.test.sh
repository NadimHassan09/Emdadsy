#!/usr/bin/env bash
# Tests for ops/server/emdad-image-cleanup, the daily Docker image clean-up.
# The real problem (2026-12-12): the server's `docker image prune -af --filter until=24h` deleted the
# previous release's images after a day, so `emdad-prod rollback` and the automatic undo of a publish
# (both `up --no-build`) could not start the previous release. A fake `docker` answers with chosen
# images and records what the script deletes; nothing touches a real Docker.
# Run: bash ops/server/tests/image-cleanup.test.sh
set -uo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd)
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
fails=0
ok()   { echo "ok   $1"; }
bad()  { echo "FAIL $1"; fails=$((fails + 1)); }
at()   { date -u -d "$1" '+%Y-%m-%d %H:%M:%S +0000 UTC'; }   # docker's CreatedAt format

# Fake docker: images from $T/images (repo|tag|id|created), containers' images from $T/used,
# every removal and prune appended to $T/calls.
mkdir -p "$T/bin"
cat > "$T/bin/docker" <<'FAKE'
#!/usr/bin/env bash
case "$1 ${2:-}" in
  "images --format") cat "$FAKE_DIR/images" ;;
  "ps -aq")          [ -s "$FAKE_DIR/used" ] && echo c1 ;;
  "inspect --format") cat "$FAKE_DIR/used" ;;
  "image inspect")   echo "sha256:${5:-}" ;;
  "image prune")     echo "prune $*" >> "$FAKE_DIR/calls" ;;
  "image rm")        echo "rm $3" >> "$FAKE_DIR/calls" ;;
  *)                 echo "unexpected docker $*" >&2; exit 1 ;;
esac
FAKE
chmod +x "$T/bin/docker"

run() { # run [--dry-run] : fresh call log, returns the script's output
  : > "$T/calls"
  PATH="$T/bin:$PATH" FAKE_DIR="$T" EMDAD_RELEASES_ROOT="$T/www" bash "$HERE/emdad-image-cleanup" "$@"
}
removed() { grep -qxF "rm $1" "$T/calls"; }

# Releases on disk: staging keeps 3 (live 41373f1, previous e5335c4 and 9b51afa), production 1 prepared.
mkdir -p "$T/www/emdad-staging/releases/41373f1066cbec3b9d4b6a52b83be6480e71bbc2" \
         "$T/www/emdad-staging/releases/e5335c4280d715f9c98124ac3228a57a922a67df" \
         "$T/www/emdad-staging/releases/9b51afae59736941da03d49d4c7fc83402400d0e" \
         "$T/www/emdad-prod/releases/de439c88f425ba0355f3067a523269736f1036a9"
: > "$T/used"
{
  echo "emdad-staging-backend|41373f1066cb|a1|$(at '-1 hour')"
  echo "emdad-staging-backend|e5335c4280d7|a2|$(at '-30 hours')"
  echo "emdad-staging-backend|9b51afae5973|a3|$(at '-5 days')"
  echo "emdad-staging-backend|0aaaaaaaaaaa|a4|$(at '-6 days')"
  echo "emdad-staging-backend|0bbbbbbbbbbb|a5|$(at '-7 days')"
  echo "emdad-prod-backend|de439c88f425|p1|$(at '-20 days')"
  # Three newer production images without a release folder: only the folder rule keeps de439c8.
  echo "emdad-prod-backend|1ccccccccccc|p2|$(at '-2 days')"
  echo "emdad-prod-backend|1ddddddddddd|p3|$(at '-3 days')"
  echo "emdad-prod-backend|1eeeeeeeeeee|p4|$(at '-4 days')"
  echo "emdad-zztest-db|t1|z1|$(at '-2 days')"
  echo "emdad-zztest-db|t2|z2|$(at '-3 days')"
  echo "emdad-zztest-db|t3|z3|$(at '-4 days')"
  echo "emdad-zztest-db|t4|z4|$(at '-5 days')"
  echo "postgres|16-alpine|b1|$(at '-3 days')"
  echo "node|22-bookworm|b2|$(at '-2 hours')"
  echo "redis|7|b3|$(at '-10 days')"
  echo "<none>|<none>|d1|$(at '-10 days')"
} > "$T/images"
echo "sha256:b3" > "$T/used"   # a stopped container still uses redis:7

out=$(run)
removed "emdad-staging-backend:e5335c4280d7" && bad "C1 a previous release 30 h old was deleted" \
  || ok "C1 the previous release (30 h old) is kept: rollback can start it"
removed "emdad-staging-backend:9b51afae5973" && bad "C2 the oldest kept release (5 days) was deleted" \
  || ok "C2 every release folder's image is kept, even 5 days old"
removed "emdad-prod-backend:de439c88f425" && bad "C3 a prepared production release was deleted" \
  || ok "C3 a prepared production release (20 days old, behind 3 newer images) is kept: its folder exists"
if removed "emdad-staging-backend:0aaaaaaaaaaa" && removed "emdad-staging-backend:0bbbbbbbbbbb"; then
  ok "C4 images of releases the release commands already dropped (no folder, beyond the newest 3) are deleted"
else bad "C4 old images without a release folder were not deleted"; fi
if ! removed "emdad-zztest-db:t1" && ! removed "emdad-zztest-db:t2" && ! removed "emdad-zztest-db:t3" \
   && removed "emdad-zztest-db:t4"; then
  ok "C5 without any release folder, the newest 3 images of a service stay and the 4th goes"
else bad "C5 keep-newest-3 floor: $(grep zztest "$T/calls" | tr '\n' ' ')"; fi
removed "redis:7" && bad "C6 an image used by a stopped container was deleted" \
  || ok "C6 an image a container still uses is kept"
if removed "postgres:16-alpine" && ! removed "node:22-bookworm"; then
  ok "C7 other images: unused and older than 24 h deleted, younger kept (the old rule)"
else bad "C7 other images: $(grep -E 'postgres|node' "$T/calls" | tr '\n' ' ')"; fi
grep -q "^prune image prune -f$" "$T/calls" && ok "C8 dangling layers are pruned (only -f, never -a)" \
  || bad "C8 dangling prune call: $(grep prune "$T/calls")"
grep -q "<none>" "$T/calls" && bad "C9 tried to remove a <none> entry by name" || ok "C9 untagged entries are left to the dangling prune"
grep -qE "emdad-image-cleanup: kept [0-9]+, removed 4$" <<<"$out" && ok "C10 the summary line counts the 4 removals" \
  || bad "C10 summary: $(tail -1 <<<"$out")"

out=$(run --dry-run)
[ -s "$T/calls" ] && bad "C11 a dry run changed something: $(tr '\n' ' ' < "$T/calls")" || ok "C11 a dry run removes and prunes nothing"
if grep -q "^REMOVE  emdad-zztest-db:t4" <<<"$out" && grep -q "^keep    emdad-staging-backend:e5335c4280d7 (release folder)" <<<"$out"; then
  ok "C12 a dry run lists what it would keep and remove, with the reason"
else bad "C12 dry-run listing: $out"; fi

[ "$fails" = 0 ] && echo "all image clean-up tests passed" || { echo "$fails image clean-up test(s) failed"; exit 1; }

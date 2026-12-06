#!/usr/bin/env bash
# Migration guard for CI.
#
# Usage: check-migrations.sh <base-commit>
#
# Fails when:
#   - a migration that already exists on the base commit is edited, renamed or deleted.
#     Prisma stores a checksum for every applied migration, so changing one breaks `migrate deploy`
#     on staging and production, and the edit never reaches databases that already applied it.
#   - a new migration can destroy data (DROP TABLE / COLUMN / SCHEMA / TYPE, TRUNCATE, DELETE FROM,
#     ALTER COLUMN ... TYPE, RENAME) and does not say why with a line
#         -- emdad-allow-destructive: <reason>
#     Releases only add (expand, then contract in a later release), so the previous release can
#     always run on the new schema and a code-only rollback never loses data (ops/server/README.md).
#   - a new migration sorts before the newest migration of the base commit. Existing databases
#     would apply it last and fresh ones (CI, new installs) first, in a different order.
#
# Warns (does not fail) when:
#   - a new migration changes existing rows (UPDATE ... SET): the release rehearsal reports the
#     effect on a copy of production and the owner approves it before publishing
#   - an enum value is added and the same value appears again in the same file (PostgreSQL refuses
#     to use a new enum value in the transaction that added it, error 55P04; comparing as text is fine)
#   - schema.prisma changed but no new migration was added
set -euo pipefail

BASE="${1:?base commit required}"
MIGRATIONS_DIR="backend/prisma/migrations"
SCHEMA="backend/prisma/schema.prisma"
ALLOW_MARK='--[[:space:]]*emdad-allow-destructive:[[:space:]]*[^[:space:]]'

if ! git cat-file -e "${BASE}^{commit}" 2>/dev/null; then
  echo "Base commit ${BASE} is not available; skipping the migration guard."
  exit 0
fi

failed=0

# 1) Existing migrations must never change.
while IFS=$'\t' read -r status path rest; do
  [ -z "${status:-}" ] && continue
  case "$status" in
    M*|D*|R*)
      echo "::error file=${path}::Existing migration changed (${status}). Add a new migration instead of editing, renaming or deleting an old one."
      failed=1
      ;;
  esac
done < <(git diff --name-status "${BASE}" HEAD -- "${MIGRATIONS_DIR}" | grep -v 'migration_lock.toml' || true)

new_files=$(git diff --name-only --diff-filter=A "${BASE}" HEAD -- "${MIGRATIONS_DIR}" | grep 'migration.sql$' || true)

# 2) New migrations must sort after every migration the base already has.
newest_base=$(git ls-tree --name-only "${BASE}" "${MIGRATIONS_DIR}/" | xargs -r -n1 basename | grep -E '^[0-9]{14}_' | sort | tail -n1 || true)
for f in $new_files; do
  name=$(basename "$(dirname "$f")")
  if [ -n "$newest_base" ] && [[ "$name" < "$newest_base" ]]; then
    echo "::error file=${f}::Migration ${name} sorts before ${newest_base}, the newest migration already on the base. Rename its folder to a later timestamp so every database applies migrations in the same order."
    failed=1
  fi
done

# 3) New migrations: destructive statements need an explicit reason; data changes are flagged.
destructive='DROP[[:space:]]+(TABLE|COLUMN|SCHEMA|TYPE)|TRUNCATE|DELETE[[:space:]]+FROM|ALTER[[:space:]]+COLUMN[^;]+[[:space:]]TYPE[[:space:]]|RENAME[[:space:]]+(TO|COLUMN)'
datachange='UPDATE[[:space:]]+[^;]+[[:space:]]SET[[:space:]]'
for f in $new_files; do
  echo "New migration: ${f}"
  # Comment lines are ignored when matching statements (they often describe what is NOT done).
  code=$(sed -E 's/--.*$//' "$f" | tr '\n' ' ')
  if grep -qiE "$destructive" <<<"$code"; then
    if grep -qiE -e "$ALLOW_MARK" "$f"; then
      echo "::warning file=${f}::Destructive statement allowed by its emdad-allow-destructive reason: $(grep -iE -e "$ALLOW_MARK" "$f" | head -n1 | sed -E 's/^[[:space:]]*--[[:space:]]*//')"
    else
      while IFS=: read -r line text; do
        [ -z "${line:-}" ] && continue
        echo "::error file=${f},line=${line}::Destructive statement: ${text}. Releases only add; remove things in a later release once no code uses them. If this is really needed, add a line '-- emdad-allow-destructive: <reason>' and get the owner's approval."
      done < <(sed -E 's/--.*$//' "$f" | grep -n -i -E "$destructive" || true)
      # A statement split over lines may not show above; the file still fails.
      failed=1
    fi
  fi
  if grep -qiE "$datachange" <<<"$code"; then
    echo "::warning file=${f}::Changes existing rows (UPDATE). The release rehearsal shows the effect on a copy of production; the owner approves it before publishing."
  fi
  while read -r value; do
    [ -z "$value" ] && continue
    uses=$(grep -o -i -E "'${value}'" <<<"$code" | wc -l)
    if [ "$uses" -gt 1 ]; then
      echo "::warning file=${f}::Enum value '${value}' is added and appears again in the same migration. Using a new enum value in the transaction that added it fails (55P04); compare as text or use it in a later migration."
    fi
  done < <(grep -o -i -E "ADD[[:space:]]+VALUE[[:space:]]+(IF[[:space:]]+NOT[[:space:]]+EXISTS[[:space:]]+)?'[^']+'" <<<"$code" | sed -E "s/.*'([^']+)'/\1/" || true)
done

# 4) Schema changed without a migration.
if git diff --quiet "${BASE}" HEAD -- "${SCHEMA}"; then
  :
elif [ -z "$new_files" ]; then
  echo "::warning file=${SCHEMA}::schema.prisma changed but no new migration was added. Production and staging only change through migrations."
fi

if [ "$failed" -ne 0 ]; then
  echo "Migration guard failed."
  exit 1
fi
echo "Migration guard passed."

#!/usr/bin/env bash
# Migration guard for CI.
#
# Usage: check-migrations.sh <base-commit>
#
# Fails when a migration that already exists on the base commit is edited, renamed or deleted.
# Prisma stores a checksum for every applied migration, so changing one breaks `migrate deploy`
# on staging and production, and the edit never reaches databases that already applied it.
#
# Warns (does not fail) when:
#   - a new migration contains statements that can destroy or rewrite data
#   - schema.prisma changed but no new migration was added
set -euo pipefail

BASE="${1:?base commit required}"
MIGRATIONS_DIR="backend/prisma/migrations"
SCHEMA="backend/prisma/schema.prisma"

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

# 2) New migrations: flag statements that can destroy or rewrite data.
new_files=$(git diff --name-only --diff-filter=A "${BASE}" HEAD -- "${MIGRATIONS_DIR}" | grep 'migration.sql$' || true)
pattern='DROP[[:space:]]+(TABLE|COLUMN|SCHEMA|TYPE|INDEX)|TRUNCATE|DELETE[[:space:]]+FROM|UPDATE[[:space:]]+[^;]+[[:space:]]SET|ALTER[[:space:]]+COLUMN[^;]+TYPE|RENAME[[:space:]]+(TO|COLUMN)'

for f in $new_files; do
  echo "New migration: ${f}"
  while IFS=: read -r line text; do
    [ -z "${line:-}" ] && continue
    echo "::warning file=${f},line=${line}::Data-changing or destructive statement. Confirm a backup plan and that the previous release still runs on the new schema: ${text}"
  done < <(grep -n -i -E "$pattern" "$f" || true)
done

# 3) Schema changed without a migration.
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

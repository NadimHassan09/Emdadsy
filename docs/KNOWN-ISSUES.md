# Known issues at the start of this repository

## Before any database deployment
- Migration `20261223120100_oms_field_delivery_return_backfill` changes existing data and is not applied in production. Decide before the next `prisma migrate deploy`.
- Migration `20260818150000_shipping_method_unset_until_stage` is recorded as applied in the existing databases but its file is missing. A database built only from migrations may differ from production.

## Local database
- `prisma migrate deploy` fails on an empty database at `20260608141000_backup_storage_settings_uuid` (updates a UUID column with the text `default`).
- `db push` + `db:bootstrap` + `db:seed` works but gives 93 tables, 5 functions, 4 triggers and 0 check constraints; the production database has 118, 31, 39 and 54. Behaviour that depends on the database can differ locally.
- For a database with production's exact structure, restore `backend/prisma/snapshot` instead (see its README). CI does this. With it, all integration tests pass.
- The production app's database user is a superuser, so the 36 row-level security policies are bypassed in production but enforced on staging (non-superuser). Owner decision.

## Security
- `backend/prisma/seed.ts` creates demo users (`@emdad.example`, `@acme.example`) with a password written in the file. Active accounts with these domains exist in the current server databases: disable them or change their passwords.

## Build
- This tree has not been built from a clean clone yet.

## Tests
- Some tests under `qa/` have known failures; the last full run predates the latest source changes.
- Creating `viewer` and `inventory_controller` system users is blocked by the database check `chk_user_company_role` (open decision).

## Old server directories
- Production's database has 799 `documents.file_path` rows pointing into the old staging directory (and the old staging database had 382 pointing into production's). Staging is fixed (its copy now uses `/app/storage`); production still reads those PDFs from `/var/www/emdad-sy-3pl-wms-staging`, so keep that folder until production is fixed.
- Old staging (PM2 `emdad-wms-backend-staging`, host database `wms_db_staging`) is stopped but kept as a fallback since the Docker cutover ([STAGING.md](STAGING.md)).
- The existing production directory must not be updated with `git pull` from an old branch that stops tracking `node_modules`, `dist` or `backend/storage`: the pull would delete them. Move uploads outside the code directory first.
- Secrets that were ever committed to the previous repository must be rotated.

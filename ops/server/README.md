# Server release commands

How a commit reaches staging and then production, safely. These files are installed on the server; the
server runs them, GitHub never does (except the staging deploy through the deploy key).

| File | Installed as | Purpose |
| --- | --- | --- |
| `emdad-staging` | `/usr/local/sbin/emdad-staging` | Deploy a commit to staging, keep its archive, approve it for production |
| `emdad-prod` | `/usr/local/sbin/emdad-prod` | Prepare, publish, roll back production; the one-time move from PM2 to Docker |
| `lib/emdad-release.sh` | `/usr/local/lib/emdad/` | Shared functions (lock, backups, data check, health checks, maintenance) |
| `nginx/maintenance.conf.tmpl` | `/etc/nginx/emdad/<instance>-maintenance.conf` | `/maintenance.json` and the closed page |
| `nginx/emdad-docker-proxy.conf`, `nginx/prod-site.conf.tmpl` | `/etc/nginx/emdad/`, `sites-available/*.docker` | Production sites on Docker (enabled only by the cutover) |
| `maintenance/closed.html`, `closed.json` | `/var/www/emdad-maintenance/<instance>/` | What users and API clients get while the site is closed |
| `emdad-image-cleanup` | `/usr/local/sbin/`, cron `/etc/cron.d/docker-image-prune` (03:19) | Daily Docker image clean-up that keeps every release's images (see "Image clean-up") |
| `install.sh` | | Installs all of the above |

## The flow

```text
merge to main ──CD──▶ emdad-staging <sha>        build, back up, migrate, start, check; keeps the archive
                       (test staging)
                       emdad-staging approve <sha>
                         ▼
                       emdad-prod prepare <sha>  no effect on users: build production's images from that
                                                 archive, rehearse the migration on a fresh copy of
                                                 production, write a report (data changes, timings)
                         ▼  owner approves the report's data changes and the time
                       emdad-prod publish <sha> --in 10 --expected 15
                         T-10  banner in both portals (/maintenance.json)
                         T 0   closed page (Nginx 503) → stop app → verified pg_dump → in-database copy
                               → migrate → data check → start new release → automatic checks
                               → you check through the private link → emdad-prod open
                               any failure, `abort`, or no answer in 20 min → copy renamed back,
                               previous release started, site reopened. Nothing is lost.
```

While the site is closed nothing writes to the database, so going back inside the window is exact.
After opening: `emdad-prod rollback` (previous code, same database) is safe because migrations only add
(rules below). One exception: once orders in the new Syrian pound exist, it refuses to start a release from
before the lira, which would read 3,000 lira as 3,000 dollars. Then switch new orders to dollars and repair
with a new release. Tests: `bash ops/server/tests/rollback-lira.test.sh`.

**The daily check of the lira.** `emdad-prod lira-check` prints eleven counts and only reads. Every count must be 0:
lines in another currency than their order, totals that mix lira and dollars, a paid COD that is not settled, a fee
that is not its dollar price at the settlement's rate, and so on. Lines 7, 8 and 10 (a shipping fee of 0, a fee above
100 dollars, no rate that day) may be right for one order: look at it and write down why. Right after a release and
before `emdad-prod open`, run `emdad-prod lira-check <db>_pre_<commit12>` (the copy `emdad-prod status` shows): line 11
then says how many dollar orders, CODs and settlements the release itself changed. Later it would count people's work.
On staging: `emdad-staging lira-check`. Tests: `ops/server/tests/lira-check.test.sh`, where each count is seen wrong once.

`emdad-prod rollback --with-database` is for a release that damaged data, by the
owner's decision only: the newer database is kept as `<db>_damaged_<time>` for manual recovery.

Right after `open`, run the carrier catch-up for the window start (admin → Admin → Carrier catch-up, the
closing time T 0): carrier webhooks got 503 while the site was closed and may never be resent; the page
lists the orders whose carrier status, recorded by the poll, is ahead of them, and a super admin applies it.

Staging and production share one lock (`/run/lock/emdad-release.lock`): a staging deploy waits while a
production publish runs.

## Migration rules (how records are never lost)

1. **Forward only.** Never edit, rename or delete a migration that exists on `develop`
   (`.github/scripts/check-migrations.sh` fails the PR).
2. **Expand, then contract.** A release only adds: tables, nullable columns or columns with a default,
   indexes, enum values. Remove or rename in a later release, once no running code uses the old shape.
   CI fails on `DROP TABLE|COLUMN|SCHEMA|TYPE`, `TRUNCATE`, `DELETE FROM`, `ALTER COLUMN … TYPE` and
   `RENAME` unless the migration says why: `-- emdad-allow-destructive: <reason>` (owner approval).
3. **Name new migrations after the newest one.** CI fails a migration that sorts before the newest on
   the base branch (existing databases would apply it in a different order than new ones).
4. **Enum values:** add in one migration, use in the next (PostgreSQL error 55P04). CI warns.
5. **Data changes** (`UPDATE`, backfills) are listed in the prepare report with their effect on a copy of
   production; the owner approves them before publishing. CI warns.
6. **Migrations run only in the release step**, right after a verified backup: servers set
   `MIGRATE_ON_START=false`, so a crash restart or a reboot never migrates, and a failed migration
   (Prisma P3009) can never block the previous release from starting. Local Docker keeps `true`.
7. **Checked live**: a missing table or column, or a table with fewer rows after migrating, rolls back
   automatically (`--allow-row-decrease` only for a release whose report shows and explains it).

## Install or update the commands

From an unpacked copy of the repository on the server (the live staging release has one):

```sh
bash /var/www/emdad-staging/current/ops/server/install.sh                  # commands + snippets
bash /var/www/emdad-staging/current/ops/server/install.sh --staging-nginx  # + staging sites include them
bash /var/www/emdad-staging/current/ops/server/install.sh --prod-sites     # + production *.docker sites (not enabled)
```

## Set up an instance

`/var/www/<instance>/shared/` (root only, never in Git):

| File | Contents |
| --- | --- |
| `compose.env` | `COMPOSE_PROJECT_NAME=<instance>`, `NODE_ENV=production`, `SEED_DEMO_DATA=false`, `MIGRATE_ON_START=false`, `POSTGRES_USER`, random `POSTGRES_PASSWORD`, `POSTGRES_DB=wms_db`, `POSTGRES_INITDB_ARGS=--locale=C.UTF-8`, `BIND_ADDRESS=127.0.0.1`, `BACKEND_PORT`/`ADMIN_PORT`/`CLIENT_PORT`, memory limits |
| `backend.env` | Production's current `backend/.env` without `DATABASE_URL`, `NODE_ENV`, `PORT`, storage paths. The secrets stay the same (`JWT_SECRET`, `JWT_REFRESH_SECRET`, `CLIENT_JWT_SECRET`, `BACKUP_ENCRYPTION_KEY`), or users are logged out and existing encrypted backups become unreadable |
| `frontend.env`, `client-frontend.env` | Build-time values of the portals (may be empty) |
| `instance.conf` (emdad-prod only) | see below |

`instance.conf` for production:

```sh
PUBLIC_HOSTS="admin.emdadsy.com client.emdadsy.com"
TEST_INSTANCE=false
LEGACY_DB=wms_db                                    # host PostgreSQL (until the cutover)
LEGACY_APP_DIR=/var/www/emdad-sy-3pl-wms
LEGACY_EXTRA_STORAGE=/var/www/emdad-sy-3pl-wms-staging/backend/storage   # 799 documents live there
LEGACY_BACKUPS_DIR=/var/lib/emdad-wms/backups/production
PM2_APP=emdad-wms-backend
NGINX_SITES="emdad-wms-admin emdad-wms-client"
```

Production ports: 3201 / 8280 / 8281. A throwaway test instance (`emdad-prodtest`) uses other ports,
`TEST_INSTANCE=true`, empty `PUBLIC_HOSTS` and no `PM2_APP`/`NGINX_SITES`; remove it with
`EMDAD_INSTANCE=emdad-prodtest emdad-prod destroy-test-instance`.

## The one-time move to Docker (first production release)

Production today: PM2 `emdad-wms-backend`, host PostgreSQL `wms_db`, Nginx serving the `dist` folders.
`emdad-prod cutover <sha>` moves it in one window:

1. Before: `emdad-prod prepare <sha>` (rehearses on a copy of the host database), and a full rehearsal on
   a test instance: `EMDAD_INSTANCE=emdad-prodtest emdad-prod cutover <sha>` (restore, file copy, path
   rewrite, migrate, start, checks; nothing of production is changed). Note the time it took.
2. Announce the window by message (the PM2 version has no banner).
3. `emdad-prod cutover <sha>` (type `CUTOVER`): the production sites switch to the `*.docker` files with
   the closed page on, PM2 stops, the host database is dumped (verified) and restored into Docker, the
   uploads and the application's backups are copied into the volumes, document and backup paths are
   rewritten to `/app/storage` and `/app/backups` (every file checked), migrations, start, checks.
4. You check through the private link, then `emdad-prod open`: the site opens, PM2's app is deleted and
   saved, so a reboot can never start a second production backend.
5. `abort`, any failure, or no answer in 20 minutes: original sites back, `pm2 start`. The host database
   was never written to, so nothing is lost.

The old folder, the host database and the original Nginx files stay untouched as the fallback; delete
them only with the owner's approval, after some weeks.

## Manual recovery (the commands said "the site STAYS CLOSED")

The commands fail closed: if going back did not work, users see the closed page and nothing is deleted.

```sh
emdad-prod status                         # step, database copies, containers
journalctl -u emdad-prod-publish -n 200   # what happened
```

- The database copy is `<db>_pre_<commit12>`; the dump is in `/var/backups/emdad-prod/`.
- Put the copy back by hand (inside the db container):
  `ALTER DATABASE wms_db RENAME TO wms_db_failed_manual; ALTER DATABASE wms_db_pre_<commit12> RENAME TO wms_db;`
- Start the previous release: `docker compose -p emdad-prod --project-directory /var/www/emdad-prod/releases/<prev> up -d --no-build`
- Reopen: `emdad-prod maintenance open`.

## Notes

- Daily jobs run in UTC inside the backend: 03:00 cycle count, 04:00 billing usage, 05:15 and 05:30
  backup cleanup, 06:00 overdue invoices and carrier sync, 08:00 reminders, 18:00 carrier sync, and the
  nightly database backup. Missed runs do not catch up: publish away from them.
- Outbound client webhooks and carrier sync catch up after the window; inbound webhooks depend on the
  sender retrying while the API answers 503 with `Retry-After`.
- The closed page and `/maintenance.json` are served by host Nginx, so they work with every container down.
- `prepare` refuses an archive that is not approved, does not match its checksum, or is not the commit it
  claims to be (`git get-tar-commit-id`). `publish` refuses a rehearsal older than 24 hours or one made
  at a different migration level than production has now.

## Image clean-up

`emdad-prod rollback`, `emdad-staging rollback` and the automatic undo inside a publish start the previous
release from its images (`--no-build`). A plain `docker image prune -af --filter until=24h` deletes those
images after a day, so the previous release could no longer start. `emdad-image-cleanup` runs daily
instead (installed by `install.sh`; log `/var/log/emdad-image-cleanup.log`) and keeps, whatever their age:

- the images of every folder in `/var/www/emdad-*/releases/` (live, previous, prepared). The release
  commands keep 3 releases and remove older ones' images themselves;
- the 3 newest images of each emdad service (`emdad-<instance>-<service>`), even without a folder;
- any image a container uses.

Everything else unused and older than 24 hours goes, plus dangling layers. `emdad-image-cleanup --dry-run`
lists what it would keep and remove, with the reason. Tests: `bash ops/server/tests/image-cleanup.test.sh`.

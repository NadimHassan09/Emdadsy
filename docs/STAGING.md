# Staging: how it works and how to use it

Staging runs in Docker on the client's server, next to production but fully separate from it.
It is deployed automatically from `main`. Read [CI-CD.md](CI-CD.md) for the pipeline and
[DOCKER.md](DOCKER.md) for the images.

## Daily use

| | |
| --- | --- |
| Admin portal | https://staging-admin.emdadsy.com |
| Client portal | https://staging-client.emdadsy.com |
| Data | A copy of the old staging data, taken at the cutover (2026-11-29). Same users and passwords as before. |

To get a change onto staging:

1. Branch from `develop`, open a PR into `develop`. CI must pass ("CI result").
2. Merge into `develop`.
3. Open a PR from `develop` into `main`. CI runs again; `main` needs one approving review.
4. Merge. GitHub runs **CD staging** (Actions tab): CI again on the merge commit, then **Deploy to
   staging**. The deploy log in that job shows every step on the server. Typical time: 10 to 25
   minutes in total; the build on the server is cached, so small changes are quicker.
5. When the job is green, staging runs the new commit. If it is red, read the job log: a failed
   build or migration leaves the previous release running; a release that starts but is
   unhealthy is replaced by the previous one automatically.

You never need to log in to the server to deploy.

During a deploy or rollback the containers are recreated, so staging is unavailable for about
20 to 30 seconds (open pages reconnect by themselves).

## What the deploy does (on the server)

`/usr/local/sbin/emdad-staging <commit>`, called by the GitHub job over SSH:

1. Lock, then check memory and disk (production shares the server).
2. Unpack the commit into `/var/www/emdad-staging/releases/<commit>` and add the server
   settings from `/var/www/emdad-staging/shared/`.
3. Build the images one at a time: `emdad-staging-{db,backend,admin,client}:<commit 12>`.
4. `pg_dump` the staging database and verify it (`/var/backups/emdad-staging/pre-<commit>-<time>.dump`).
5. `prisma migrate deploy` in a one-off container from the new backend image.
6. Recreate the containers, then check the backend, both portals and both public domains.
7. Unhealthy: start the previous release again. The database is **never** restored
   automatically (a person decides; see Rollback).

Three releases with their images and ten database dumps are kept.

## On the server (root)

```bash
emdad-staging status                   # live commit, containers, last deploys, latest dumps
emdad-staging logs backend             # follow logs: backend | admin | client | db
emdad-staging rollback                 # previous release again, code only
emdad-staging rollback --with-database # also restore the dump taken before the live release; asks you to type RESTORE
```

Database shell:

```bash
cd /var/www/emdad-staging/current
docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
```

| What | Where |
| --- | --- |
| Containers | Docker project `emdad-staging`: `db` (PostgreSQL 16), `backend`, `admin`, `client` |
| Ports (127.0.0.1 only) | backend 3101, admin 8180, client 8181. Host Nginx forwards the domains to 8180/8181 |
| Uploads, documents, media | volume `emdad-staging_backend_storage` (`/app/storage` in the backend) |
| App backups | volume `emdad-staging_backend_backups` (`/app/backups`) |
| Database files | volume `emdad-staging_db_data` |
| Settings | `/var/www/emdad-staging/shared/`: `compose.env` (project, ports, DB password, memory limits), `backend.env` (secrets, CORS, features), `frontend.env`, `client-frontend.env` |
| Deploy history | `/var/www/emdad-staging/shared/deploys.log` |
| Pre-deploy dumps | `/var/backups/emdad-staging/` |
| Host Nginx | `/etc/nginx/sites-available/emdad-wms-staging-*`, `snippets/emdad-staging-docker-proxy.conf`, `conf.d/03-emdad-staging-docker-upstream.conf` |

### Changing a setting

Edit the file in `shared/`, then redeploy: re-run the latest **CD staging** run in GitHub
(Actions → CD staging → Re-run all jobs). Frontend values are baked in at build time, so they
always need a redeploy. `backend.env` must not set `DATABASE_URL`, `NODE_ENV`, `PORT`,
`PUPPETEER_EXECUTABLE_PATH` or storage paths; the containers set them, and the deploy refuses
otherwise.

### Never

- `docker compose down -v` for staging: it deletes the database and the uploads.
- `SEED_DEMO_DATA=true` on staging (the backend refuses it in production mode anyway).
- Point anything at production (PM2 `emdad-wms-backend`, database `wms_db`,
  `/var/www/emdad-sy-3pl-wms`). Staging never touches them.
- Edit code on the server. Change it in Git; CD brings it.

## Rollback

- **Code only** (`emdad-staging rollback`): the previous release's containers start again.
  Migrations already applied stay. Fine when the change had no migration, or the old code works
  on the newer schema.
- **Code and database** (`emdad-staging rollback --with-database`): also replaces the staging
  database with the dump taken just before the live release was deployed. Everything written to
  staging since that deploy is lost. A safety dump of the current database is taken first.

## Tested on 2026-11-29

- CI on GitHub: all jobs pass, including the new Docker job (images, full stack, logins,
  Socket.IO, PDF in the container, production-mode restart).
- First deploy with the server command: build and start in 400 s, all containers healthy.
- Data copy: users, products, documents, migration history, RLS policies, triggers and
  functions identical to the old staging database.
- Public URLs through Cloudflare: both portals, `/api` health and readiness, Socket.IO handshake,
  SPA deep links, admin and client logins, a stored document PDF, product images, and a newly rendered
  invoice PDF (Chromium in the container).
- Automatic rollback: a deliberately broken release was detected and the previous release was
  back and healthy within about 80 seconds; the deploy was reported as failed.
- The GitHub deploy key: refuses every command except a commit id, has no shell, cannot forward ports.
- First deploy by GitHub (merge of `develop` into `main`, commit `2203fe3`): CI and deploy green;
  on the server 247 s (cached build, verified backup, migrations, switch, health checks).
- Manual rollback to the previous release and back: about 24 seconds each.
- `rollback --with-database`: safety dump taken, database replaced by the pre-deploy dump (all
  tables, RLS policies and rows back), previous release healthy; then rolled forward again.
- In a browser: the admin portal logs in, the dashboard shows the staging data, the websocket
  connects (HTTP 101 through host Nginx).

## The 2026-11-29 cutover (what changed on the server)

- New: Docker staging under `/var/www/emdad-staging`, deploy command `/usr/local/sbin/emdad-staging`,
  deploy user `emdad-deploy` (key in GitHub secrets, sudo only for that command), 4 GB swap file.
- The old staging data was copied in: database `wms_db_staging` (host PostgreSQL) → container,
  stored file paths changed to `/app/storage/...` and `/app/backups/...`, uploads (800 MB) and app
  backups (146 MB) copied into the volumes.
- The four staging Nginx sites now forward everything to the containers. The originals are in
  `/root/emdad-nginx-cutover/orig-<time>/`.
- The old PM2 process `emdad-wms-backend-staging` was stopped and removed from PM2's saved list
  (the list before is in `/root/emdad-nginx-cutover/dump.pm2.before-cutover`). Production's PM2
  process was not touched.
- Left in place, unchanged, as a fallback: `/var/www/emdad-sy-3pl-wms-staging`, the host database
  `wms_db_staging`, and `/var/lib/emdad-wms/backups/staging`. Delete them only after the owner
  agrees.

To go back to the old staging (emergency only): copy the files from
`/root/emdad-nginx-cutover/orig-<time>/` back to `/etc/nginx/sites-available/`, run
`nginx -t && systemctl reload nginx`, start the old backend with PM2 from
`/var/www/emdad-sy-3pl-wms-staging/backend` (`dist/src/main.js`, name `emdad-wms-backend-staging`),
and stop the containers (`cd /var/www/emdad-staging/current && docker compose stop`, never `down -v`). Data
written to the Docker staging since the cutover is not in the old database.

## Open decisions for the owner

- **Row-level security**: the container database user is a superuser, so the 36 RLS policies
  are bypassed on staging, as they are in production today. The old staging enforced them.
- **Cross-environment file paths**: in the production database, 799 `documents.file_path` rows
  point into the old staging directory (`/var/www/emdad-sy-3pl-wms-staging/...`), so production
  reads those PDFs from the staging folder. Do not delete the old staging folder until this is
  fixed in production.
- Ports 3000 and 3001 are open to the internet (ufw inactive); 3001 is now unused.
- Migration baselining (see KNOWN-ISSUES.md) and the production release step (not written yet).

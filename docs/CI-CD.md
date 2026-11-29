# CI/CD

## Pipeline

```text
feature/* ──PR──► develop ──PR──► main ──► CD staging ──(deliberate publish, not automated)──► production
              CI            CI          CI again on the merge commit, then deploy
```

| Workflow | When | What |
| --- | --- | --- |
| `ci.yml` | PR into `develop` or `main`, push to `develop` | Migration guard, backend unit + integration tests and build, admin portal tests and build, client portal tests and build, Docker images and the whole application running in containers |
| `cd-staging.yml` | Push to `main` (a merged PR) | Runs `ci.yml` on the merge commit; if it passes, sends that commit to the server, which builds it and releases it as **staging** |

GitHub never connects to production. Production is published from staging by a separate,
deliberate step (not written yet).

## Required check

Branch rules on `develop` and `main` should require one check: **CI result**. It fails if any
required job fails, so jobs can be added later without changing the rules.

## Jobs

- **Migration guard** (PRs only). Fails if an existing migration is edited, renamed or deleted:
  applied migrations are checksummed, so the change would break `migrate deploy` and never reach
  databases that already ran it. Add a new migration instead. Warns on new migrations that drop,
  truncate, delete, update or retype data, and on `schema.prisma` changes without a migration.
- **Backend**: `npm ci`, `prisma validate`, `prisma generate`, type check (app and integration
  tests), unit tests, build. One unit test renders a PDF and needs Chrome at
  `/usr/bin/google-chrome` (or `PUPPETEER_EXECUTABLE_PATH`).
- **Backend (database)**: restores production's structure from `backend/prisma/snapshot`
  (no data), runs `prisma migrate deploy` so the PR's new migrations are rehearsed on top of it,
  seeds, and runs the integration tests. Its last step records whether `migrate deploy` works on
  an empty database (known to fail; does not block). Refresh the snapshot after each production
  release ([how](../backend/prisma/snapshot/README.md)).
- **Admin portal**: Vitest unit tests and production build.
- **Client portal**: Vitest unit tests (`npm test`, files `src/**/*.unit.spec.ts`) and production build.
- **Docker** (`.github/scripts/docker-smoke.sh`, also runs on a developer machine): builds the
  four images one at a time, starts everything on a fresh database (built from the snapshot,
  migrated, seeded), and checks: backend ready, both portals and their `/api` proxy, admin and
  client logins, the Socket.IO handshake, a PDF rendered by Chromium inside the backend container
  (non-root), `pg_dump`/`pg_restore` 16, writable volumes. Then it does what a deploy does on the
  existing database in server mode (`NODE_ENV=production`): a one-off migration container, a
  backend restart, readiness and login again, and it checks that production mode refuses to seed.

The `qa/` Playwright suite is not run in CI. It runs against staging only.

## Staging deploy

The deploy job streams `git archive <commit>` over SSH as the user `emdad-deploy`. That key can
run only one command, `/usr/local/sbin/emdad-staging <commit>` (no shell, no forwarding). The
command:

1. takes a lock (one deploy at a time) and refuses if memory or disk is low (production shares
   the server)
2. unpacks the commit into `/var/www/emdad-staging/releases/<commit>` and adds the server's
   settings from `/var/www/emdad-staging/shared/` (the release's `.env` gets `IMAGE_TAG=<commit>`)
3. builds the images one after another (`emdad-staging-db|backend|admin|client:<commit>`); the
   running containers are not touched
4. takes a `pg_dump` of the staging database and verifies it can be read back
   (`/var/backups/emdad-staging/pre-<commit>-<time>.dump`)
5. runs `prisma migrate deploy` in a one-off container from the new backend image
6. recreates the containers on the new images and checks the backend, both portals and both
   public domains through host Nginx
7. if the new release is unhealthy, starts the previous release again. **The database is never
   restored automatically**; the dump is kept and a person decides.

A running deploy is never cancelled (it may be migrating). The deploy job runs only while the
repository variable `STAGING_DEPLOY_ENABLED` is `true`. Three releases (and their images) and
ten dumps are kept.

### Staging on the server

Day-to-day guide for developers: [STAGING.md](STAGING.md).

| What | Where |
| --- | --- |
| Admin portal | https://staging-admin.emdadsy.com (host Nginx → `127.0.0.1:8180`) |
| Client portal | https://staging-client.emdadsy.com (host Nginx → `127.0.0.1:8181`) |
| Backend (server only) | `127.0.0.1:3101` |
| Containers | Docker project `emdad-staging`: `db`, `backend`, `admin`, `client` |
| Data | Docker volumes `emdad-staging_db_data`, `emdad-staging_backend_storage` (uploads), `emdad-staging_backend_backups` |
| Settings | `/var/www/emdad-staging/shared/` (`compose.env`, `backend.env`, `frontend.env`, `client-frontend.env`) |
| Deploy history | `/var/www/emdad-staging/shared/deploys.log` |

Operations, as root on the server:

```bash
emdad-staging status                   # live release, containers, last deploys, backups
emdad-staging logs backend             # follow logs (backend, admin, client, db)
emdad-staging rollback                 # previous release again (code only)
emdad-staging rollback --with-database # also restore the dump taken before the current release (asks to confirm; later data is lost)
```

Changing a setting: edit the file in `shared/`, then redeploy (re-run the last CD run in GitHub,
or merge the next change). Frontend values are baked in at build time, so they always need a
rebuild. Never run `docker compose down -v` for staging: it deletes the database and uploads.

The staging PostgreSQL runs in its own container, separate from the host PostgreSQL that serves
production. Its app user is the container's superuser, so row-level security is bypassed, as it
is in production today.

# CI/CD

## Pipeline

```text
feature/* ──PR──► develop ──PR──► main ──► CD staging ──(deliberate publish, not automated)──► production
              CI            CI          CI again on the merge commit, then deploy
```

| Workflow | When | What |
| --- | --- | --- |
| `ci.yml` | PR into `develop` or `main`, push to `develop` | Migration guard, backend unit tests + build, admin portal tests + build, client portal build |
| `cd-staging.yml` | Push to `main` (a merged PR) | Runs `ci.yml` on the merge commit; if it passes, sends that commit to the server, which builds and releases it in the **staging** directory |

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
- **Backend**: `npm ci`, `prisma validate`, `prisma generate`, type check, unit tests, build.
  One unit test renders a PDF and needs Chrome at `/usr/bin/google-chrome` (or
  `PUPPETEER_EXECUTABLE_PATH`). On Windows or macOS that test fails locally unless Chrome is found.
- **Backend (database)**: restores production's structure from `backend/prisma/snapshot`
  (no data), runs `prisma migrate deploy` so the PR's new migrations are rehearsed on top of it,
  seeds, and runs the integration tests. Blocking. Its last step records whether `migrate deploy`
  works on an empty database (known to fail; does not block). Refresh the snapshot after each
  production release ([how](../backend/prisma/snapshot/README.md)).
- **Admin portal**: Vitest unit tests and production build.
- **Client portal**: production build.

The `qa/` Playwright suite is not run in CI. It runs against staging only.

## Staging deploy

The deploy job streams `git archive <commit>` over SSH. The SSH key is locked on the server to one
command, which:

1. takes a lock (one deploy at a time) and refuses if memory or disk is low (production shares the server)
2. unpacks the commit into `releases/<commit>` and links the shared env files and uploads
3. builds backend, admin portal and client portal one after another
4. takes a verified `pg_dump` of the staging database
5. runs `prisma migrate deploy`
6. switches `current` to the new release and reloads the staging backend
7. checks health; if it fails, switches the code back. **The database is never restored
   automatically**; the dump is kept and a person decides.

A running deploy is never cancelled (it may be migrating). The deploy stays off until the
repository variable `STAGING_DEPLOY_ENABLED` is `true`.

## What the CD expects from the Docker work

The CD currently builds with npm and runs the backend with PM2. When the Docker setup lands, only
the server-side deploy command changes (build images and restart containers instead of npm and
PM2); the workflows stay the same. To make that switch simple, the Docker setup should provide:

| Need | Why |
| --- | --- |
| A backend image built from the repo (`backend/Dockerfile`), Node 22, running as a non-root user, started with `node dist/src/main.js` | That is where `nest build` puts the entry point (`npm run start:prod` points at `dist/main`, which does not exist) |
| Chrome (or Chromium) inside the backend image, path in `PUPPETEER_EXECUTABLE_PATH` | PDFs (GRN, delivery notes, waybills, invoices) are rendered with it |
| The Prisma CLI available in the image, or a separate migrate step/image | CD runs `prisma migrate deploy` before switching; `prisma` is a devDependency today |
| Uploads mounted as a volume at `<workdir>/storage` | Several code paths write to `process.cwd()/storage` regardless of settings |
| Env passed at run time from a file outside the repo (`env_file`) | Staging and production keep their own env files on the server |
| Frontend builds that take `VITE_*` values as build arguments | Vite bakes them in at build time, so each environment builds its own |
| Separate compose project names per environment (`emdad-staging`, `emdad-prod`), backend bound to `127.0.0.1:3001` / `127.0.0.1:3000` | Environments must stay independent; host Nginx keeps TLS and proxies to them |
| A healthcheck on `/api/ops/health/ready` | The deploy waits for it before declaring success |
| PostgreSQL stays on the host for staging and production (the compose database is for local use only) | Data, backups and the one live instance on port 5432 stay where they are |
| Images tagged with the commit id | A release and its rollback are identified by commit |

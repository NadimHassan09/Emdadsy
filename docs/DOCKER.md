# EMDAD WMS: Docker setup, and what the CI/CD needs to change

Written 2026-11-29 by the Dockerization side, for the CI/CD side.
It answers `HANDOFF-dockerization.md` (the CI/CD team's notes) and replaces its assumptions where they differ.

| Label | Meaning |
| --- | --- |
| **CONFIRMED** | Decided by the owner. Follow it. |
| **VERIFIED** | Tested on the owner's Windows machine (Docker Desktop 29.6, Compose 5.3) on 2026-11-29. |
| **NOT VERIFIED** | Expected to work; nobody has run it yet. |
| **RECOMMENDED** | Our suggestion. Not approved. |
| **OPEN** | Needs the owner's decision. |

## 1. Decisions that change the CI/CD assumptions (CONFIRMED by the owner)

| CI/CD assumption (`HANDOFF-dockerization.md`, `docs/CI-CD.md`) | Decision |
| --- | --- |
| PostgreSQL stays on the host for staging/production; compose DB is local only (§6) | **Staging runs PostgreSQL in a container** (`db` service), data in a Docker volume on the VPS disk. No host networking, no `pg_hba.conf` change. `docs/CI-CD.md` needs updating. |
| Frontends as static files for host Nginx (§9 q5) | **Four containers / four images**: `db`, `backend`, `admin`, `client`. Each frontend image is Nginx serving the built app and forwarding `/api/`, `/media/`, `/realtime/`, `/socket.io/` to the backend. Host Nginx keeps TLS and forwards each domain to one container port. |
| Separate migration container | Not needed: the backend container runs `prisma migrate deploy` every time it starts (see §5 for how to run it on its own before switching). |
| Frontend `VITE_*` passed as build arguments | Passed as a **file**: `frontend/.env` and `client-frontend/.env` are read by `vite build` inside the image build. Put the environment's file there before building (§4). |
| Developers run npm locally | Developers need **only Docker and Git**. They see changes by rebuilding (`docker compose up -d --build`), the same way staging does. No live-reload containers. |
| Production | **Not changed now.** The same compose file is meant to run production later (`emdad-prod`), on the owner's approval. |

Unchanged and respected: no registry; build separately in each environment; GitHub never reaches production;
env files never in Git; staging and production fully independent; one heavy build at a time on the server.

## 2. What is in the repository

| File | Purpose |
| --- | --- |
| `docker-compose.yml` | The four services, volumes, ports, memory limits. Default project name `emdad`. |
| `docker/postgres/Dockerfile` | `postgres:16-alpine` + init scripts: extensions, `production-schema.sql`, `production-migrations.sql`. |
| `backend/Dockerfile` | Two stages (`build`, `runtime`) on `node:22-bookworm-slim`. Runtime: Chromium, PostgreSQL 16 client tools, `tini`, user `node` (uid 1000). |
| `backend/docker-entrypoint.sh` | Local secret defaults (only when `NODE_ENV` is not `production`), `REDIS_ENABLED=false` default, `prisma migrate deploy`, optional local seed, then the app. |
| `frontend/Dockerfile`, `client-frontend/Dockerfile` | Build with Node 22 (Debian), serve with `nginx:1.27-alpine`. Build context is the repository root (they import `../shared`). |
| `docker/nginx/default.conf.template` | Web server config shared by both frontends: SPA fallback, proxying, websocket upgrade, timeouts (API 90 s, websockets 3600 s), 200 MB uploads, keeps `X-Forwarded-Proto` from host Nginx. |
| `.dockerignore` | Keeps `.git`, `node_modules`, `dist`, runtime data and **every `.env` except the two frontend ones** out of images. |
| `.env.example` (root) | Compose-level settings: project name, image tag, mode, seed, DB credentials, ports, memory limits. |
| `backend/.env.example`, `frontend/.env.example`, `client-frontend/.env.example` | Per-app settings, annotated for Docker. |
| `.gitattributes` | `*.sh`, `Dockerfile`, `*.conf.template`, `*.sql` keep LF line endings (Windows checkouts). |
| `README.md`, `backend/prisma/snapshot/README.md` | Local instructions switched to Docker. The snapshot README's "Local test database" section was rewritten (it assumed PostgreSQL on host port 5432, which is no longer published). Its refresh procedure is untouched. |

`.github/workflows/*` were **not** changed; that is yours (§7).

## 3. How it works

### Database (`db`)
- First start with an **empty** volume: PostgreSQL runs `/docker-entrypoint-initdb.d/` in order:
  `00-extensions.sql`, `10-production-schema.sql`, `20-production-migrations.sql`. This is the CI method from
  `backend/prisma/snapshot`, so the snapshot keeps working only if you keep refreshing it after each production release.
- Any later start (volume not empty): the scripts do **not** run. A refreshed snapshot only affects new, empty databases.
- No published port. Access: `docker compose exec db psql -U postgres -d wms_db`.
- Health check is `pg_isready -h 127.0.0.1` (over **TCP**, on purpose): during first-time setup PostgreSQL answers on
  its socket only, and a socket check reported "healthy" before the structure was loaded, so the backend lost the race. VERIFIED fixed.
- First start takes about 50 s (structure load). VERIFIED.

### Backend (`backend`)
- Start sequence (`docker-entrypoint.sh`): `prisma migrate deploy` → seed **only if** `SEED_DEMO_DATA=true` →
  `node dist/src/main.js`. Seed with `NODE_ENV=production` is refused (container exits).
- Image env: `NODE_ENV=production`, `PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium`,
  `BACKUP_PG_DUMP_PATH`/`BACKUP_PG_RESTORE_PATH` = PostgreSQL 16 tools, `BACKUP_STORAGE_PATH=/app/backups`.
- Compose **overrides** `NODE_ENV`, `PORT=3000`, `DATABASE_URL` (built from `POSTGRES_*`, host `db`) and
  `SEED_DEMO_DATA` from the root `.env`. Values for these in `backend/.env` are ignored.
- Everything else comes from `backend/.env` (`env_file`, optional; missing file = local defaults).
- `node_modules` includes dev dependencies, because the Prisma CLI and `ts-node` (used by the in-app backup
  restore's `npm run db:seed`) are dev dependencies. Image size about 2.2 GB. RECOMMENDED later: move `prisma` to
  `dependencies` and prune.
- Volumes: `backend_storage` → `/app/storage` (all uploads: media, documents, archives, fx config),
  `backend_backups` → `/app/backups`.
- Health check: `GET /api/ops/health/ready`. Published on the host as `127.0.0.1:${BACKEND_PORT:-3000}` only.
- Redis: there is no Redis container; `REDIS_ENABLED` defaults to `false` (same as staging today).

### Frontends (`admin`, `client`)
- Published as `${BIND_ADDRESS:-127.0.0.1}:${ADMIN_PORT:-8080}` and `:${CLIENT_PORT:-8081}`.
- Same-origin API: admin `VITE_API_URL=/api`, client `VITE_API_URL` empty → `/api/client`. Do not set absolute
  API URLs in Docker builds.
- The upstream is resolved at request time (Docker DNS), so a frontend keeps running while the backend restarts.

### Names and isolation
- Containers, images, network and **volumes** are prefixed with the compose project name. `emdad-staging` and
  `emdad-prod` therefore never share a database or uploads, even with the same compose file.
- Volumes belong to the **project name, not the directory**. A `releases/<commit>` layout keeps the same data
  across releases as long as the project name stays the same.
- Images: `<project>-db|backend|admin|client:${IMAGE_TAG}`. Use the commit id as `IMAGE_TAG` on servers.

## 4. Per-environment configuration

Root `.env` (next to `docker-compose.yml`), example for staging:

```dotenv
COMPOSE_PROJECT_NAME=emdad-staging
IMAGE_TAG=<commit id>
NODE_ENV=production
SEED_DEMO_DATA=false
POSTGRES_USER=wms_staging
POSTGRES_PASSWORD=<random, no URL special characters: openssl rand -hex 24>
POSTGRES_DB=wms_db_staging
BIND_ADDRESS=127.0.0.1
ADMIN_PORT=<free port, e.g. 8180>
CLIENT_PORT=<free port, e.g. 8181>
BACKEND_PORT=<3001 after cutover; a free port before it (PM2 staging holds 3001)>
DB_MEM_LIMIT=1g
BACKEND_MEM_LIMIT=2g
WEB_MEM_LIMIT=128m
```

`backend/.env` for staging: the current staging values, with these changes:
- `JWT_SECRET`, `CLIENT_JWT_SECRET` required (production mode has no defaults).
- `CORS_ORIGINS` = the https staging domains (production mode rejects `localhost`).
- **Remove or change `DOCUMENT_STORAGE_DIR`**: it points inside the old staging directory. Unset = `/app/storage/...` (the volume).
- Remove `DATABASE_URL`, `PORT`, `NODE_ENV` (compose sets them), `PUPPETEER_EXECUTABLE_PATH` (image sets it),
  and any `BACKUP_PG_*`/`BACKUP_STORAGE_PATH` pointing at host paths.

`frontend/.env` and `client-frontend/.env` for staging: `VITE_API_URL=/api` (admin) and empty (client); every
`VITE_MOCK_*` empty. They are baked in at build time, so they must be in place **before** `docker compose build`.

With the planned `releases/<commit>` + `shared/` layout, link or copy before building:
`shared/compose.env → .env`, `shared/backend.env → backend/.env`, `shared/frontend.env → frontend/.env`,
`shared/client-frontend.env → client-frontend/.env`. Uploads are no longer a shared directory: they are the volume.

## 5. Server deploy command with Docker (RECOMMENDED; replaces the npm/PM2 steps)

```bash
cd /var/www/emdad-staging/releases/<commit>          # unpacked + env files linked (§4)
export IMAGE_TAG=<commit>                             # or set it in .env
# 1. Build one image at a time (2 CPUs, no swap; the backend build needs about 4 GB):
docker compose build db && docker compose build backend && docker compose build admin && docker compose build client
# 2. Verified backup of the staging database before migrating (host file, outside Docker):
docker compose exec -T db pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc > /var/backups/emdad-staging/pre-<commit>.dump
#    verify, e.g. pg_restore --list on the file
# 3. Migrate with the NEW image, before switching (runs the entrypoint, then exits):
docker compose run --rm --no-deps backend true
# 4. Switch: recreate only what changed, then wait for health:
docker compose up -d --no-build
#    wait until: curl -fsS http://127.0.0.1:${BACKEND_PORT}/api/ops/health/ready
# 5. On failure: roll back code by starting the previous images (no rebuild), database untouched:
IMAGE_TAG=<previous commit> docker compose up -d --no-build
```

Notes:
- Keep the previous release's images (and the last few) for rollback; prune older ones on purpose
  (`docker image rm <project>-backend:<old>` …), never `docker system prune -a` blindly.
- A previous image starting against a newer database runs `migrate deploy` first; Prisma reports migrations missing
  from its folder but does not fail. VERIFIED: the snapshot already contains one such migration
  (`20260818150000_shipping_method_unset_until_stage`) and `migrate deploy` succeeds. Old code on a newer schema is
  still a compatibility question (additive migrations), not a Docker one.
- **Never** run `docker compose down -v` in a deploy or rollback: it deletes the database and uploads volumes.
- Never seed staging or production (`SEED_DEMO_DATA=false`; the entrypoint refuses `true` in production mode).
- Host Nginx: `staging-admin.emdadsy.com` → `http://127.0.0.1:${ADMIN_PORT}`,
  `staging-client.emdadsy.com` → `http://127.0.0.1:${CLIENT_PORT}`, for **all paths** (the containers handle `/api`,
  `/media`, websockets). Keep the websocket upgrade headers and long timeouts on the host side too, set
  `X-Forwarded-Proto https`, and `client_max_body_size` at least 200m.
- The old warning "do not run compose on the server (port 5432)" no longer applies: the database port is not
  published. **Port clashes still matter**: production PM2 uses 3000 and staging PM2 uses 3001 until cutover, so
  set `BACKEND_PORT`, `ADMIN_PORT` and `CLIENT_PORT` to free ports (check `ss -ltnp`).

## 6. First staging cutover (one time; OPEN items need the owner)

1. Create the project with an **empty** volume once so the structure loads:
   `docker compose up -d db` (waits for the init scripts).
2. **OPEN, owner's call: copy the current staging data** (earlier suggestion: copy it, keep the original).
   If yes (RECOMMENDED path, NOT VERIFIED):
   `pg_dump -Fc wms_db_staging` from host PostgreSQL → in the container: drop and recreate the database, then
   `pg_restore --no-owner --no-privileges` the full dump (structure + data + `_prisma_migrations`), instead of
   keeping the snapshot structure. Note the known difference: staging `oms_returns.carrier_return_stage` is `text`.
3. Copy uploads into the volume and give them to uid 1000:
   `docker run --rm -v emdad-staging_backend_storage:/dst -v <old staging>/backend/storage:/src:ro alpine sh -c 'cp -a /src/. /dst/ && chown -R 1000:1000 /dst'`
   (about 815 MB).
4. Start the rest on temporary ports, test through host Nginx on a test location, then switch the staging domains,
   stop PM2 id 1 (`emdad-wms-backend-staging`) only after cutover, and move `BACKEND_PORT` to 3001 if wanted.
   Never touch PM2 id 0 or `wms_db`.
5. Host PostgreSQL then still runs for production only. Revoke the staging DB user's access to `wms_db` and drop
   `wms_db_staging` only after the owner approves.

**OPEN, RLS:** the container's DB user (`POSTGRES_USER`) is a superuser, so the 36 RLS policies are **bypassed**,
like production today and unlike current staging (`wms_staging_app` enforced them). RECOMMENDED later: an
application role without superuser for the backend, owner role for migrations.

## 7. CI changes we recommend (yours to make)

Add a `docker` job to `.github/workflows/ci.yml` and to the `needs:` of `result`. Every command below was run
locally and passed (VERIFIED), except on a GitHub runner (NOT VERIFIED):

```yaml
  docker:
    name: Docker (build + start + health)
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@v4
      - run: docker compose config -q
      - run: docker compose build db && docker compose build backend && docker compose build admin client
      - run: docker compose up -d
      - name: Wait for backend health
        run: |
          for i in $(seq 1 60); do
            curl -fsS http://127.0.0.1:3000/api/ops/health/ready && exit 0; sleep 5; done
          docker compose logs; exit 1
      - name: Smoke tests
        run: |
          curl -fsS -o /dev/null http://127.0.0.1:8080/
          curl -fsS -o /dev/null http://127.0.0.1:8081/
          curl -fsS -o /dev/null -X POST -H 'Content-Type: application/json' \
            -d '{"email":"superadmin@emdad.example","password":"demo123"}' http://127.0.0.1:8080/api/auth/login
          test "$(docker compose exec -T backend id -u)" != "0"
          docker compose exec -T backend test -x /usr/bin/chromium
      - if: always()
        run: docker compose down -v
```

Also useful (VERIFIED locally): the three integration suites pass **inside Docker** against the compose database
(15 + 3 + 4 = 22 checks), run from the build stage because the runtime image has no TypeScript sources:

```bash
docker build --target build -f backend/Dockerfile -t emdad-backend-buildstage .
docker run --rm --network emdad_default -e NODE_ENV=test -e JWT_SECRET=ci-only-secret-xxxxxx \
  -e CLIENT_JWT_SECRET=ci-only-secret-yyyyyy -e REDIS_ENABLED=false \
  -e "DATABASE_URL=postgresql://postgres:postgres@db:5432/wms_db?schema=public" \
  emdad-backend-buildstage npm run test:integration:sprint2   # also :barcode, :audit
```

Your existing `backend-db` job can stay as it is (it uses its own PostgreSQL service).
`cd-staging.yml` should not need changes; only the server command (§5) changes.

## 8. What was verified locally (2026-11-29)

| Check | Result |
| --- | --- |
| All four images build from a clean checkout (no `.env` files, no `node_modules`) | Pass. Sizes: db 421 MB, backend 2.2 GB, admin 80 MB, client 76 MB |
| `docker compose up` from empty volumes: snapshot loads, `migrate deploy`, seed, backend healthy | Pass, 60 s, 0 restarts |
| Admin login and dashboard (browser and API) | Pass |
| Client portal login and dashboard (browser and API) | Pass |
| PDF rendering (client API docs PDF, 247 KB) with Chromium in the image | Pass |
| Upload (avatar, processed by `sharp`), served back through the admin container | Pass |
| Websocket (Socket.IO `/realtime`) through the admin container | Pass |
| SPA deep links (`/some/route`) | Pass |
| `docker compose down` then `up`: database row and uploaded file still there | Pass |
| `docker compose down -v` then `up`: fresh database again | Pass |
| Backend process not root (uid 1000) | Pass |
| Integration suites inside Docker (22 checks) | Pass |

NOT VERIFIED: build on the Linux server or a GitHub runner; ARM/Apple Silicon (Debian `chromium` exists for arm64,
untested); https cookies behind host Nginx (`Secure` cookies are set when `NODE_ENV=production`); staging data copy;
in-app backup/restore from the UI inside Docker; memory use under real load with the default limits.

## 9. Known limits and follow-ups

- The frontend build id has no commit (no `.git` in the build context). RECOMMENDED: a small `vite.config.ts`
  change to read `GIT_COMMIT` from the environment, passed as a build argument.
- Migrations still cannot build a database alone; everything depends on the snapshot being refreshed after each
  production release. Baselining is still OPEN.
- `20261223120100_oms_field_delivery_return_backfill` is applied automatically on new databases (no data there, harmless).
  It will run on production's next `migrate deploy` (still OPEN for the owner).
- The backend image keeps dev dependencies (§3).
- `docker compose down -v` deletes data. It is documented in `README.md` and here; never script it on servers.

## 10. Finance release (settlements): one-time steps

The finance redesign (plans with OMS fee and COD %, default shipping price list, settlements) needs these
steps once, on staging first, then production. Run commands inside the backend container
(`docker compose exec backend ...`).

1. **Owner approves the default shipping price list** before release. Proposal from production data (2026-11-30):
   $3.50 for every governorate, $4.50 for Hasakah. The migration creates $3.50 everywhere; Hasakah is changed in
   Shipping Fee Rates after approval.
2. **Shipping weight settings** (base weight, increment, increment charge) must be filled in Shipping Fee Rates.
   Production has none, so no order gets a fee until they are set.
3. **Set `FINANCE_CUTOVER_AT`** (ISO date, UTC) in the backend environment: the day the new rules start.
   Orders dispatched before it are settled COD-only (their fees were in the legacy cycle invoices).
   Without it, settlements refuse to start and cycle invoices keep the old behaviour.
4. **Database migrations** run as usual (`prisma migrate deploy` in the entrypoint):
   `20261231120000_finance_plan_rates_shipping_defaults` and `20261231130000_settlements` (additive only).
5. **Dry run** (writes nothing; counts and totals only):
   `npm run finance:migrate-history -- --review-file=/tmp/finance-review.json`
   On the 2026-11-30 production copy: 37 clients, 15 drafts, 135 order lines, available COD $8,077.00 (reconciles
   with the database), 24 legacy invoices $3,243.50, net $4,833.50, 72 carrier quotes stored as costs, 22 orders
   to review (21 delivered COD orders without a COD record, 1 cancelled order with an open COD).
6. **Apply** after the owner reviews the dry run: `npm run finance:migrate-history -- --apply`.
   It creates one **Draft** per client (nothing issued or paid; legacy invoices untouched). Safe to run again:
   clients that already have their migration draft are skipped.
7. Finance reviews each draft in Admin > Finance > Settlements before issuing it.

# EMDAD 3PL WMS / OMS

Warehouse and order management system for a 3PL operator.

## Layout

| Path | Content |
| --- | --- |
| `backend/` | NestJS API, Prisma schema and migrations |
| `frontend/` | Admin portal (React + Vite) |
| `client-frontend/` | Client portal (React + Vite) |
| `shared/` | Design system, shared helpers, Syria location data |
| `qa/` | Playwright test suite (runs against staging) |
| `docker/`, `docker-compose.yml` | Local PostgreSQL |
| `docs/` | Known issues |

## Local development

Requirements: Node.js, npm, Docker (or a local PostgreSQL 16).

```bash
docker compose up -d
cp backend/.env.example backend/.env        # fill in the required values
cd backend && npm ci && npm run db:generate
npx prisma db push && npm run db:bootstrap && npm run db:seed
npm run start:dev
```

For a database with production's exact structure (needed by the integration tests), restore the
[schema snapshot](backend/prisma/snapshot/README.md) instead of `db push`.

`npm run db:migrate` fails on an empty database, so local setup uses `db push`. The local database is
**incomplete compared with staging and production** (see [known issues](docs/KNOWN-ISSUES.md)).

The seed creates demo users with a public password. Use it for local databases only.

```bash
cd frontend && cp .env.example .env && npm ci && npm run dev
```

```bash
cd client-frontend && cp .env.example .env && npm ci && npm run dev
```

## Branches

- `develop`: day-to-day work. Feature branches start from `develop` and merge back into it.
- `main`: release branch. Only tested work is merged into it from `develop`.

There are no staging or production branches.

## Release flow

CI and the staging deploy are described in [docs/CI-CD.md](docs/CI-CD.md). The production publish is not automated.

1. Develop on your own machine and push to GitHub.
2. Merge `develop` into `main`. This will trigger the CD pipeline, which publishes to **staging only**.
3. Test the release on staging.
4. If it passes, publish from the staging directory to production with the publish and migration scripts.
5. If it fails, fix it in the repository and release to staging again.

GitHub never publishes to production directly. Never edit code on the server.

Server configuration (web server, process manager, environment files) lives on the server, not here.

Read [docs/KNOWN-ISSUES.md](docs/KNOWN-ISSUES.md) before the first deployment.

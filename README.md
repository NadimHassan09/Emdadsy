# EMDAD 3PL WMS / OMS

Warehouse and order management system for a 3PL operator.

## Layout

| Path | Content |
| --- | --- |
| `backend/` | NestJS API, Prisma schema and migrations |
| `frontend/` | Admin portal (React + Vite) |
| `client-frontend/` | Client portal (React + Vite) |
| `shared/` | Design system, shared helpers, Syria location data |
| `qa/` | Playwright test suite (staging only) |
| `deploy/` | Nginx configuration and certificate script |
| `docker/`, `docker-compose.yml` | Local PostgreSQL |
| `ecosystem*.config.js` | PM2 process definitions |
| `docs/` | Notes the test suite reads, and known issues |

## Local development

Requirements: Node.js, npm, PostgreSQL 16.

```bash
docker compose up -d
cp backend/.env.example backend/.env        # fill in the required values
cd backend && npm ci && npm run db:generate && npm run db:migrate && npm run start:dev
```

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

## Release flow (agreed, automation not written yet)

1. Develop on your own machine and push to GitHub.
2. Merge `develop` into `main`. This will trigger the CD pipeline, which publishes to **staging only**.
3. Test the release on staging.
4. If it passes, publish from the staging directory to production with the publish and migration scripts.
5. If it fails, fix it in the repository and release to staging again.

GitHub never publishes to production directly. Never edit code on the server.

`deploy/` and `ecosystem*.config.js` still contain the current server's paths.

Read [docs/KNOWN-ISSUES.md](docs/KNOWN-ISSUES.md) before the first deployment.

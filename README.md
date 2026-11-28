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

## Release flow (agreed, automation not written yet)

1. Change the code in this repository (`main`).
2. CI checks pass.
3. Publish to the **staging** directory on the server and test there.
4. If staging passes, publish from staging to **production** with the publish and migration scripts.
5. If it fails, fix in the repository and publish to staging again.

Never edit code directly on the server.

`deploy/` and `ecosystem*.config.js` still contain the current server's paths.

Read [docs/KNOWN-ISSUES.md](docs/KNOWN-ISSUES.md) before the first deployment.

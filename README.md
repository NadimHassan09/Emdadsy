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
| `docker/`, `docker-compose.yml`, `*/Dockerfile` | Docker setup (see [docs/DOCKER.md](docs/DOCKER.md)) |
| `docs/` | Docker, CI/CD, staging, known issues |

## Local development

Requirements: **Docker** (Docker Desktop on Windows/macOS) and Git. Nothing else.

```bash
docker compose up -d --build     # build the four images and start everything
docker compose down              # stop (data is kept)
```

| URL | App | Demo login (local only) |
| --- | --- | --- |
| http://localhost:8080 | Admin portal | `superadmin@emdad.example` / `demo123` |
| http://localhost:8081 | Client portal | `client@acme.example` / `demo123` |

- Four containers: `db` (PostgreSQL 16), `backend`, `admin`, `client`.
- The first start builds the database from production's structure ([schema snapshot](backend/prisma/snapshot/README.md)),
  applies newer migrations and loads demo data. Data stays in Docker volumes on your machine.
- After changing code: `docker compose up -d --build` (only changed images rebuild).
- No configuration files are needed locally. To change settings copy the `.env.example` files
  (root, `backend/`, `frontend/`, `client-frontend/`) to `.env`; never commit `.env` files.
- `docker compose down -v` **deletes** the local database and uploads.

Details, server use and troubleshooting: [docs/DOCKER.md](docs/DOCKER.md).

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

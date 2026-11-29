# Production schema snapshot

Builds a test database with **production's exact structure**: tables, functions, triggers,
row-level security policies, check constraints and partitions. `prisma db push` cannot do this,
because many of those objects come from migration SQL that `schema.prisma` does not describe.

| File | Content |
| --- | --- |
| `production-schema.sql` | `pg_dump --schema-only` of production. No rows. |
| `production-migrations.sql` | Production's applied migrations (`_prisma_migrations`), so `prisma migrate deploy` applies only newer ones |

CI uses it in the "Backend (database integration tests)" job. Every pull request's new
migrations are therefore applied to production's real structure before they reach staging.

## Local database (Docker)

`docker compose up` does this automatically: on the first start with an empty data volume the `db`
container loads `docker/postgres-init.sql`, `production-schema.sql` and `production-migrations.sql`
(see `docker/postgres/Dockerfile`), and the `backend` container then runs `prisma migrate deploy`
and, locally, the seed. To rebuild the local database from scratch: `docker compose down -v && docker compose up -d`
(this deletes local data and uploads).

Run the integration tests against it (the runtime image has no TypeScript sources, so use the build stage):

```bash
docker build --target build -f backend/Dockerfile -t emdad-backend-buildstage .
docker run --rm --network emdad_default -e NODE_ENV=test   -e JWT_SECRET=local-test-only-secret-xx -e CLIENT_JWT_SECRET=local-test-only-secret-yy -e REDIS_ENABLED=false   -e "DATABASE_URL=postgresql://postgres:postgres@db:5432/wms_db?schema=public"   emdad-backend-buildstage npm run test:integration:sprint2
```

The local `postgres` user is a superuser, so row-level security policies exist but are not
enforced in these tests.

## Refresh (after each production release)

Run on the server as root. Both commands only read.

```bash
sudo -u postgres pg_dump --schema-only --no-owner --no-privileges --no-comments -d wms_db \
  | grep -v -e '^\\restrict' -e '^\\unrestrict' > production-schema.body.sql
sudo -u postgres psql -d wms_db -At -c "select format('INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count) VALUES (%L, %L, %L, %L, NULL, NULL, %L, %s);', id, checksum, finished_at, migration_name, started_at, applied_steps_count) from _prisma_migrations where finished_at is not null and rolled_back_at is null order by migration_name" > production-migrations.body.sql
```

Keep the header comments of the two files, replace the rest with the new output, and scan it
before committing: no `COPY`/`INSERT` rows in the schema file, no emails, hostnames, IP
addresses or key-like strings.

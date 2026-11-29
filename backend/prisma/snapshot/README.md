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

## Local test database

```bash
docker compose up -d                       # local PostgreSQL 16 (extensions from docker/postgres-init.sql)
psql "postgresql://postgres:postgres@localhost:5432/postgres" -c "CREATE DATABASE wms_test"
psql "postgresql://postgres:postgres@localhost:5432/wms_test" -v ON_ERROR_STOP=1 -f backend/prisma/snapshot/production-schema.sql
psql "postgresql://postgres:postgres@localhost:5432/wms_test" -v ON_ERROR_STOP=1 -f backend/prisma/snapshot/production-migrations.sql
cd backend
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/wms_test?schema=public" npx prisma migrate deploy
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/wms_test?schema=public" npm run db:seed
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

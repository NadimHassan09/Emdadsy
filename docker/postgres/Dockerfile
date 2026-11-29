# PostgreSQL 16 for EMDAD WMS. Build context: repository root.
#
# The data lives in a Docker volume on the host machine, never in this image.
# On the first start with an EMPTY data volume, PostgreSQL runs the scripts in
# /docker-entrypoint-initdb.d (alphabetical order) against POSTGRES_DB:
#
#   00  extensions (pgcrypto, btree_gist, pg_trgm)
#   10  production's structure, no rows        (backend/prisma/snapshot)
#   20  production's applied-migration history (backend/prisma/snapshot)
#
# The backend container then runs `prisma migrate deploy`, which applies only
# migrations newer than production. This is the same path CI uses; running the
# migrations alone on an empty database fails (see backend/prisma/snapshot/README.md).
#
# On later starts the data volume is not empty, so these scripts do not run again.

FROM postgres:16-alpine

COPY docker/postgres-init.sql                         /docker-entrypoint-initdb.d/00-extensions.sql
COPY backend/prisma/snapshot/production-schema.sql     /docker-entrypoint-initdb.d/10-production-schema.sql
COPY backend/prisma/snapshot/production-migrations.sql /docker-entrypoint-initdb.d/20-production-migrations.sql

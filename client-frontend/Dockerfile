# EMDAD WMS client portal. Build context: repository root (the app imports ../shared).
#
# Vite bakes settings into the JavaScript at BUILD time. They come from client-frontend/.env
# (copy client-frontend/.env.example) if it exists; otherwise the app's defaults apply.
# Change a value -> rebuild: docker compose build client

# ---------- build ----------
FROM node:22-bookworm-slim AS build
WORKDIR /app

# .npmrc sets legacy-peer-deps=true, which npm ci needs here.
COPY client-frontend/package.json client-frontend/package-lock.json client-frontend/.npmrc ./client-frontend/
RUN cd client-frontend && npm ci --no-audit --no-fund

COPY shared/ ./shared/
COPY client-frontend/ ./client-frontend/
RUN cd client-frontend && npm run build

# ---------- runtime ----------
FROM nginx:1.27-alpine AS runtime
ENV BACKEND_UPSTREAM=http://backend:3000
COPY docker/nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/client-frontend/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=15s --timeout=3s --retries=3 CMD wget -q -O /dev/null http://127.0.0.1/ || exit 1

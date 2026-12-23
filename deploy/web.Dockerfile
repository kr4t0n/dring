# syntax=docker/dockerfile:1.7
# Multi-stage production build for the dring React/Vite SPA.
#
# Renders runtime configuration into `/config.js` at container start
# (see `deploy/web.entrypoint.sh`), so a single published image can be
# retargeted across environments by setting `DRING_API_URL` on the
# container — no rebuild required.
#
# The build-time `VITE_API_BASE_URL` arg is still supported as a fallback
# for self-contained builds without runtime env configuration.

# ── Stage 1: install workspace dependencies ───────────────────────────
FROM node:22-alpine AS deps
RUN --mount=type=cache,id=npm,target=/root/.npm \
    npm install -g pnpm@10.7.0
WORKDIR /repo

COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/

RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile

# ── Stage 2: build the Vite SPA ───────────────────────────────────────
FROM deps AS builder
COPY packages/shared ./packages/shared
COPY apps/web ./apps/web

# Leave empty by default so runtime config (/config.js) takes precedence.
ARG VITE_API_BASE_URL=""
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL

RUN pnpm --filter @dring/shared build \
 && pnpm --filter @dring/web build

# ── Stage 3: nginx static-serve with runtime config hook ──────────────
FROM nginx:alpine AS runtime
COPY deploy/web.nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /repo/apps/web/dist /usr/share/nginx/html

# Hooked into nginx:alpine's stock entrypoint under /docker-entrypoint.d/
# with prefix 40- so it runs after nginx's 10-/20-/30- scripts.
COPY deploy/web.entrypoint.sh /docker-entrypoint.d/40-dring-runtime-config.sh
RUN chmod +x /docker-entrypoint.d/40-dring-runtime-config.sh

EXPOSE 80

# syntax=docker/dockerfile:1.7
# Multi-stage production build for the dring Fastify API server.
#
# Stage layout (mirroring argus/deploy/server.Dockerfile):
#   0. base     — node:22-alpine + pnpm. Shared by deps and builder so
#                 pnpm is installed once and npm cache mounts are reused.
#   1. deps     — install full workspace deps once for cache reuse.
#   2. builder  — build @dring/shared + @dring/api, then materialize a
#                 self-contained production tree with `pnpm deploy --prod`.
#   3. runtime  — minimal non-root node:22-alpine + tini that applies
#                 Drizzle migrations & ensures S3 bucket on boot, then
#                 starts `node dist/index.js`.

# ── Stage 0: shared build base with pnpm ──────────────────────────────
# Install pnpm via npm (not corepack) so the binary lives at a fixed path
# baked into the image and reuses BuildKit's npm cache mount.
FROM node:22-alpine AS base
RUN --mount=type=cache,id=npm,target=/root/.npm \
    npm install -g pnpm@10.7.0

# ── Stage 1: install workspace dependencies ───────────────────────────
FROM base AS deps
WORKDIR /repo

# Copy only workspace manifests first so dependency installation stays
# cached whenever source files change.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/

RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile

# ── Stage 2: compile TypeScript + prune production deps ───────────────
FROM deps AS builder
COPY packages/shared ./packages/shared
COPY apps/api ./apps/api

RUN pnpm --filter @dring/shared build \
 && pnpm --filter @dring/api build

# `pnpm deploy --prod --legacy` materializes a self-contained directory
# containing @dring/api's production node_modules (with @dring/shared
# resolved and its dist/ included via package.json "files").
RUN pnpm --filter @dring/api deploy --prod --legacy /deploy

# ── Stage 3: minimal non-root runtime ─────────────────────────────────
FROM node:22-alpine AS runtime
RUN apk add --no-cache tini
WORKDIR /app
ENV NODE_ENV=production

# Copy pruned production dependencies, compiled API JS, and Drizzle SQL
# migrations (dist/db/migrate.js resolves ../../drizzle -> /app/drizzle).
COPY --chown=node:node --from=builder /deploy ./
COPY --chown=node:node --from=builder /repo/apps/api/dist ./dist
COPY --chown=node:node --from=builder /repo/apps/api/drizzle ./drizzle

USER node
EXPOSE 4000
ENTRYPOINT ["/sbin/tini", "--"]
# index.ts applies Drizzle migrations and ensures the S3 bucket on boot
# before binding Fastify.
CMD ["node", "dist/index.js"]

FROM node:22-alpine AS base

RUN corepack enable && corepack prepare pnpm@10.7.0 --activate
WORKDIR /workspace

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/

RUN pnpm install --filter @dring/web... --filter @dring/shared...

COPY packages/shared ./packages/shared
COPY apps/web ./apps/web

RUN pnpm --filter @dring/shared build

EXPOSE 5173

CMD ["pnpm", "--filter", "@dring/web", "dev"]

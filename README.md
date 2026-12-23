# dring — Design Arena

`dring` (Design Ring) is an internal blind pairwise evaluation arena for comparing model-generated design artifacts across different models or repeated trials of the same model. Phase 1 focuses on **slides** (pre-rendered slide screenshots paired with preserved source files in S3), with an extensible data model and renderer registry prepared for **sheets**, **HTML**, and future **LLM-as-a-judge** evaluations.

## Key Capabilities

- **Blind Pairwise Evaluation**: Randomized Left/Right (`AB` / `BA`) ordering with zero model metadata leaked to annotators or reviewers, plus a full-viewport zoom/pan slide lightbox (`100%`–`400%` cursor-anchored zoom, drag pan, and Left/Right crop-preserving switcher).
- **Match-to-Ticket Splitting**: Partitions canonical `match_pairs` into overlapped, position-swapped `tickets` with optional intra-annotator consistency checks.
- **Multi-Dimensional Rubric**: Configurable per-dimension comparative rubric (default slides rubric: Visual Aesthetics, Layout & Hierarchy, Content Fidelity, Coherence & Flow) plus overall preference (`Left`, `Right`, `Tie`, `Both Bad`) and rationale notes.
- **Review Loop (Approve / Reject)**: Reviewers inspect submitted tickets in blind orientation and approve or reject with item-level feedback (no label overrides; rejections increment ticket revision for re-annotation).
- **Viewer Benchmarks & Gallery**: Bradley-Terry/Elo leaderboard with 95% bootstrap confidence intervals, pairwise win-rate matrix, domain/dimension breakdowns, and prompt-stacked slide gallery with per-model × per-trial comparison and source file download.
- **Admin Quality & Consistency Analytics**: Inter-annotator agreement (raw agreement, Cohen's kappa, Fleiss' kappa, Krippendorff's alpha), intra-annotator swap consistency, Left/Right position-bias audits, and labeling duration analytics.
- **Bilingual UI (English & Simplified Chinese)**: Instant `EN` / `中文` switcher in the top navigation bar and sign-in screen, with browser-language auto-detection, `localStorage` persistence (`dring.locale`), and localized rubric/status/chart labels across all role workspaces.
- **Mono Editorial Design System**: Built on `nodex` (`mono-editorial`) monochrome warm-paper tokens (`#F0EFEB` paper, `#1C1C1A` ink) so evaluated slide decks carry 100% of the visual color without UI color-cast bias.

## Prerequisites

- **Docker & Docker Compose** (recommended for all local development and integration testing)
- **Node.js >= 20** and **pnpm 10.7+** (for running local scripts, typecheck, and linting)
- **nodex CLI** (for managing Mono Editorial tokens/components and running `nodex lint`)

## Quick Start (Docker — Recommended)

1. Copy environment variables:

```bash
cp .env.example .env
```

2. Start PostgreSQL, RustFS (S3-compatible object store), API, and Web dev servers:

```bash
docker compose up --build
```

In development mode, the API automatically applies Drizzle migrations, creates the S3 bucket, and seeds sample accounts and slide decks when starting against an empty database. You can also run them manually at any time:

```bash
docker compose exec api pnpm --filter @dring/api db:migrate
docker compose exec api pnpm --filter @dring/api db:seed
```

4. Open the app:
   - Web UI: `http://localhost:5173`
   - API Health: `http://localhost:4000/health`
   - RustFS S3 Console: `http://localhost:9001`

### Seeded Local Accounts (dev only)

All seeded accounts share the local dev password `dring-dev-pass`:

- `admin@dring.local` (`admin`, `viewer`, `reviewer`, `annotator`)
- `annotator1@dring.local` (`annotator`, `viewer`)
- `annotator2@dring.local` (`annotator`, `viewer`)
- `reviewer1@dring.local` (`reviewer`, `viewer`)
- `viewer1@dring.local` (`viewer`)

## Running Tests & Quality Checks

### Full Dockerized Test Suite (isolated Postgres 16 + RustFS S3)

```bash
pnpm docker:test
```

### Local Typecheck, Lint, Design Lint, and Unit Tests

```bash
pnpm install
pnpm --filter @dring/shared build
pnpm typecheck
pnpm lint
pnpm lint:nodex
pnpm test
```

## Data Ingestion CLIs

### S3 Manifest JSON

Register tasks, prompts, models, and pre-rendered slide artifacts from an S3 manifest JSON file:

```bash
docker compose exec api pnpm --filter @dring/api ingest --file /path/to/manifest.json
```

Pass `--skip-s3-check` only when importing metadata against an offline S3 fixture.

### Streaming Lark Rollout Tarball Importer (`.tar.gz`)

Import real rollout archives (`metadata.jsonl` + `rollouts/<id>/screenshots/page_0001.jpg`) directly without extracting the full tarball to disk. Streams only selected JPEGs, verifies SHA-256 checksums, parses actual JPEG dimensions, skips already-uploaded S3 keys, and upserts idempotently via `ingestManifest`:

```bash
# Dry-run selection across all categories (offline, no DB or API required)
pnpm --filter @dring/api import:lark-tarball \
  --file /path/to/lark-slides-single-480422013.tar.gz \
  --per-category 3 \
  --dry-run

# Import directly to a remote dring API using ADMIN_API_TOKEN (presigned S3 PUT + /api/admin/ingest)
set -a && source .env.prod && set +a
pnpm --filter @dring/api import:lark-tarball \
  --file /path/to/lark-slides-single-480422013.tar.gz \
  --api-url https://dring-api.example.com \
  --limit-rollouts 10

# Or import locally against Postgres + RustFS S3 directly
set -a && source .env && set +a
pnpm --filter @dring/api import:lark-tarball \
  --file /path/to/lark-slides-single-480422013.tar.gz \
  --per-category 3
```

Supported flags: `--api-url <url>`, `--api-token <token>`, `--per-category <N>`, `--limit-packages <N>`, `--limit-rollouts <N>`, `--categories <a,b>`, `--packages <id1,id2>`, `--model-label <name>`, `--include-unmatched`, `--concurrency <N>`, `--dry-run`.

## Environment Variables

See `.env.example` for the complete list:

- `DATABASE_URL`: PostgreSQL connection string
- `API_PORT`, `API_HOST`, `CORS_ORIGIN`: Fastify API binding and CORS origin
- `JWT_SECRET`, `SESSION_COOKIE_NAME`, `COOKIE_SECURE`, `COOKIE_SAME_SITE`: HTTP-only JWT cookie settings (`COOKIE_SAME_SITE=none` with `COOKIE_SECURE=true` for cross-site domains such as `*.ts.net`)
- `ADMIN_EMAIL`, `ADMIN_PASSWORD`: Optional production bootstrap admin credentials (inserted only on first boot when `users` is empty in non-development mode)
- `ADMIN_API_TOKEN`: Optional static admin service token (>= 16 chars) accepted via `X-API-Key` or `Authorization: Bearer` for programmatic `admin`/`viewer` API calls (`POST /api/admin/users`, `POST /api/admin/uploads/presign`, `POST /api/admin/ingest`, `POST /api/admin/matches`, `GET /api/benchmark`, `GET /api/admin/analytics`); disabled when unset and blocked from human annotation/review write routes
- `S3_ENDPOINT`: Internal S3 endpoint used by the API (`http://s3:9000` in Docker)
- `S3_PUBLIC_ENDPOINT`: Browser-reachable S3 endpoint used when signing presigned GET URLs (`http://localhost:9000` in local Docker)
- `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE`, `S3_PRESIGN_TTL_SECONDS`: S3 credentials and presign config
- `VITE_API_BASE_URL` / `DRING_API_URL`: Build-time (`VITE_API_BASE_URL`) or container-runtime (`DRING_API_URL`, injected into `/config.js`) API base URL consumed by the Vite SPA

## Deployment (Docker Hub & Helm)

- **Multi-arch container images (`.github/workflows/docker-publish.yml`)**: Builds `deploy/api.Dockerfile` (`<user>/dring-api`) and `deploy/web.Dockerfile` (`<user>/dring-web`) natively on `linux/amd64` + `linux/arm64` runners and merges them into multi-arch Docker Hub manifest lists on pushes to `main`, `v*` tags, or manual `workflow_dispatch`. Requires `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` repository secrets.
- **Helm chart (`helm/dring/`) & publishing (`.github/workflows/helm-publish.yml`)**: Deploys `dring-api` and `dring-web` onto Kubernetes against external PostgreSQL and S3-compatible storage (with a ready-to-use Tailscale example in `helm/dring/examples/values.tailscale.yaml`). Pushing chart updates with a bumped `version:` in `helm/dring/Chart.yaml` publishes the `.tgz` and updates `index.yaml` on the `gh-pages` branch under `/helm/`. See [`helm/dring/README.md`](helm/dring/README.md) for install and values docs.

## Project Structure

```text
dring/
├── apps/
│   ├── api/                 # Fastify TypeScript API, Drizzle ORM, S3 service, analytics, CLI tools
│   └── web/                 # Vite React SPA, nodex Mono Editorial tokens & components, role workspaces
├── deploy/                  # Production multi-stage Dockerfiles, nginx config, runtime config entrypoint
├── helm/dring/              # Kubernetes Helm chart (API + Web Deployments, Services, split Ingresses)
├── packages/
│   └── shared/              # Shared Zod schemas, domain enums, rubric definitions, DTO types
├── docker-compose.yml       # Local dev stack (Postgres 16, RustFS S3, API, Web)
├── docker-compose.test.yml  # Isolated ephemeral Docker integration test stack
├── .github/workflows/       # CI (`ci.yml`), multi-arch Docker publish, GitHub Pages Helm chart publish
├── AGENTS.md                # Architecture & contributor guidance for AI agents
└── README.md
```

# dring — Design Arena

`dring` (Design Ring) is an internal blind pairwise evaluation arena for comparing model-generated design artifacts across different models or repeated trials of the same model. Phase 1 focuses on **slides** (pre-rendered slide screenshots paired with preserved source files in S3), with an extensible data model and renderer registry prepared for **sheets**, **HTML**, and future **LLM-as-a-judge** evaluations.

## Key Capabilities

- **Blind Pairwise Evaluation**: Randomized Left/Right (`AB` / `BA`) ordering with zero model metadata leaked to annotators or reviewers, plus a full-viewport zoom/pan slide lightbox (`100%`–`400%` cursor-anchored zoom, drag pan, and Left/Right crop-preserving switcher).
- **Match-to-Ticket Splitting**: Partitions canonical `match_pairs` into overlapped, position-swapped `tickets` with optional intra-annotator consistency checks.
- **Scheduled Match Lifecycle & Auto-Drop**: Optional `starts_at` / `ends_at` match windows let admins pre-provision `scheduled` matches and pre-assign tickets while keeping them hidden from annotators until start time. At `ends_at`, expired matches auto-transition to `completed` and never-submitted tickets (`open`, `assigned`, `in_progress`) are automatically marked `dropped` (preserving audit history while excluding them from metrics), whereas already-submitted and `rejected` revision tickets remain intact.
- **Multi-Dimensional Rubric**: Configurable per-dimension comparative rubric (default slides rubric: Visual Aesthetics, Layout & Hierarchy, Content Fidelity, Coherence & Flow) plus overall preference (`Left`, `Right`, `Tie`, `Both Bad`) and rationale notes.
- **Review Loop (Approve / Reject / Abort)**: Reviewers inspect submitted tickets in blind orientation and approve, reject with item-level feedback (no label overrides; rejections increment ticket revision for re-annotation), or abort invalid/low-quality tickets (permanently closed and excluded from all benchmark and quality analytics).
- **Team Manager Dashboard (`/manager`)**: Dedicated `manager` role supporting many-to-many layered management (each annotator can report to multiple managers) so leads can monitor their assigned annotators (questions consumed across all submitted tickets, approved/rejected/aborted/in-progress breakdowns, approval rate, median time, and L/R split) and click straight into any managed annotator's ticket for blind quick-review (`Approve` / `Reject` / `Abort`). Supports multi-manager defaults on invite links, per-user multi-manager pills, and bulk `Add` / `Remove` / `Replace` by invite batch in **Admin → Users**.
- **Viewer Benchmarks & Gallery**: Bradley-Terry/Elo leaderboard with 95% bootstrap confidence intervals, pairwise win-rate matrix, domain/dimension breakdowns, and prompt-stacked slide gallery with per-model × per-trial comparison and source file download.
- **Admin Quality & Consistency Analytics**: Per-match completion & calibration health, annotator quality & risk scorecard (leave-one-out peer consensus, hidden swap failures, pace, rationale depth, and automated risk flags), inter-annotator agreement (raw agreement, Cohen's kappa, Fleiss' kappa, nominal & ordinal Krippendorff's alpha), Left/Right position-bias audits, realistic slide-review duration percentiles (`<20s` to `8m+`), choice decisiveness breakdown, and contested-pair disagreement hotspots.
- **Invite-Gated Annotator Recruitment (`/register`)**: Supports both **single-use personal invite links** (`maxUses = 1`, batch-generatable, auto-approve default) and **multi-use cohort links** (`maxUses = N`, admin approval queue default, expiration, allowed email domains, and 1-click revoke). Captures required annotator domain background and guards against multi-registration via canonical email uniqueness (Gmail dot/plus folding), disposable email blocking, per-IP rate limiting, honeypot field, and duplicate IP/browser signal badges in **Admin → Users**.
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

## Unified `dring` CLI & Data Ingestion

`dring` ships one unified, dataset-agnostic CLI (`pnpm dring <command>`) that consumes the canonical **`dring-rollout-bundle/v1`** format (`packages/shared/src/rollout-bundle.ts`). Any external dataset or experiment output is converted by your own preparation script into a bundle directory:

```text
my-bundle/
├── bundle.json     # Optional descriptor (format: "dring-rollout-bundle/v1", optional archivePath for zero-copy .tar.gz streaming)
├── records.jsonl   # One self-contained RolloutBundleRecord JSON object per line (model, task, prompt, artifact, assets[])
└── assets/         # Referenced local asset files (or omit when bundle.json specifies archivePath)
```

### Commands

```bash
# 1. Validate a prepared bundle (schema + optional file existence check)
pnpm dring validate --input ./bundles/my-dataset --check-files

# 2. Stream-upload in bounded batches with live progress bar (remote API mode)
set -a && source .env.prod && set +a
pnpm dring upload \
  --input ./bundles/my-dataset \
  --api-url https://dring-api.example.com \
  --batch-size 100 \
  --concurrency 24

# 3. Check remote API health & current counts
pnpm dring status --api-url https://dring-api.example.com

# 4. Register a pre-uploaded S3 IngestionManifest JSON directly
pnpm dring ingest --file /path/to/manifest.json [--api-url https://dring-api.example.com] [--skip-s3-check]
```

**How `dring upload` streams large datasets safely**:
- Flushes in bounded batches (`--batch-size`, default `100`): mints fresh presigned PUT URLs per batch (`POST /api/admin/uploads/presign`, skipping existing S3 keys), uploads assets concurrently (`--concurrency`, default `16`) with SHA-256 verification and exponential-backoff retries (`--retries`, default `3`), auto-detects JPEG/PNG dimensions, and checkpoints metadata via `POST /api/admin/ingest?verifyS3=false`.
- Supports both extracted filesystem directories and zero-copy `.tar.gz` bundles (`bundle.json` with `archivePath`, streaming the tarball in a single bounded-memory pass).
- Supports `--offset <N>`, `--limit <N>`, `--no-skip-existing`, `--verify-s3`, and `--dry-run`. Omit `--api-url` to upload directly against local PostgreSQL + RustFS S3.

## Environment Variables

See `.env.example` for the complete list:

- `DATABASE_URL`: PostgreSQL connection string
- `API_PORT`, `API_HOST`, `CORS_ORIGIN`: Fastify API binding and CORS origin
- `JWT_SECRET`, `SESSION_COOKIE_NAME`, `COOKIE_SECURE`, `COOKIE_SAME_SITE`: HTTP-only JWT cookie settings (`COOKIE_SAME_SITE=none` with `COOKIE_SECURE=true` for cross-site domains such as `*.ts.net`)
- `TRUST_PROXY`, `REGISTER_RATE_LIMIT_MAX`, `LOGIN_RATE_LIMIT_MAX`: Reverse-proxy IP resolution (`TRUST_PROXY=true` behind Traefik/nginx) and per-IP sliding-window rate limits for `/api/auth/register` (default `5`/hr) and `/api/auth/login` (default `20`/15m)
- `ADMIN_EMAIL`, `ADMIN_PASSWORD`: Optional production bootstrap admin credentials (inserted only on first boot when `users` is empty in non-development mode)
- `ADMIN_API_TOKEN`: Optional static admin service token (>= 16 chars) accepted via `X-API-Key` or `Authorization: Bearer` for programmatic `admin`/`viewer` API calls (`POST /api/admin/users`, `POST /api/admin/uploads/presign`, `POST /api/admin/ingest`, `POST /api/admin/matches`, `GET /api/benchmark`, `GET /api/admin/analytics`); disabled when unset and blocked from human annotation/review write routes
- `S3_ENDPOINT`: Internal S3 endpoint used by the API (`http://s3:9000` in Docker)
- `S3_PUBLIC_ENDPOINT`: Browser-reachable S3 endpoint used when signing presigned GET URLs (`http://localhost:9000` in local Docker)
- `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE`, `S3_PRESIGN_TTL_SECONDS`: S3 credentials and presign config
- `VITE_API_BASE_URL` / `DRING_API_URL`: Build-time (`VITE_API_BASE_URL`) or container-runtime (`DRING_API_URL`, injected into `/config.js`) API base URL consumed by the Vite SPA

## Deployment (Docker Hub & Helm)

- **Multi-arch container images (`.github/workflows/docker-publish.yml`)**: Builds `deploy/api.Dockerfile` (`<user>/dring-api`) and `deploy/web.Dockerfile` (`<user>/dring-web`) natively on `linux/amd64` + `linux/arm64` runners and merges them into multi-arch Docker Hub manifest lists on pushes to `main`, `v*` tags, or manual `workflow_dispatch`. Requires `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` repository secrets.
- **Helm chart (`helm/dring/`) & publishing (`.github/workflows/helm-publish.yml`)**: Deploys `dring-api` and `dring-web` onto Kubernetes against external PostgreSQL and S3-compatible storage (with a ready-to-use Tailscale example in `helm/dring/examples/values.tailscale.yaml`). Pushing chart updates with a bumped `version:` in `helm/dring/Chart.yaml` publishes the `.tgz` and updates `index.yaml` on the `gh-pages` branch under `/helm/`. See [`helm/dring/README.md`](helm/dring/README.md) for install and values docs.

## Agent Skills

This repository includes reusable AI agent skills under `.agents/skills/`:

- **[`auto-approve`](.agents/skills/auto-approve/SKILL.md)** (`.agents/skills/auto-approve/`): Two-layer QA triage (deterministic Layer-1 via `scripts/layer1-triage.mjs` + blind semantic Layer-2 audit) and REST-API batch auto-approval (`scripts/execute-approvals.mjs`) using a dedicated least-privilege `Auto Approve` reviewer account (`roles: ['reviewer']`), keeping all flagged tickets and a stratified blind human audit holdout untouched. Works against any `dring` deployment via `DRING_API_URL`, `ADMIN_API_TOKEN`, `AUTO_APPROVE_EMAIL`/`AUTO_APPROVE_PASSWORD`, and `DATABASE_URL` (or offline SQL JSON export via `--print-sql` + `--input`).

## Project Structure

```text
dring/
├── .agents/skills/          # Repository agent skills (e.g., `auto-approve` two-layer QA triage)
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

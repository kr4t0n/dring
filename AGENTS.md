# AGENTS.md — dring Architecture & Contributor Guide

This file is the single source of truth for understanding `dring` (Design Arena) at an architectural level. Keep it updated whenever architecture, schema, or design conventions change.

## 1. System Overview & Architecture

`dring` is a pnpm TypeScript monorepo with three workspaces:

- `packages/shared` (`@dring/shared`): Canonical Zod schemas, TypeScript domain types, rubric definitions, and API request/response contracts shared across backend and frontend.
- `apps/api` (`@dring/api`): Fastify + TypeScript REST API, Drizzle ORM over PostgreSQL, AWS SDK v3 S3-compatible presigning & verification (RustFS locally, AWS S3 / R2 in production), match/ticket splitter, statistical benchmark & agreement analytics, and ingestion/seeding CLIs.
- `apps/web` (`@dring/web`): Vite + React 19 + TypeScript + Tailwind CSS SPA styled strictly with the `nodex` `Mono Editorial` design language.

### Key Design Decisions & Trade-offs

1. **Vite SPA + Dedicated Node/TS API (instead of Next.js)**:
   - `dring` is a stateful internal evaluation workbench with no SEO/SSR requirements.
   - Separating the API cleanly isolates S3 presigning, batch ingestion, ticket-splitting algorithms, statistical inference (Bradley-Terry/Elo, kappa/alpha), and future async LLM-as-a-judge workers.
2. **Canonical Pair (`match_pairs`) vs. Assigned Presentation (`ticket_items`)**:
   - `match_pairs` stores canonical pairs `(artifact_a_id, artifact_b_id)` with `artifact_a_id < artifact_b_id` inside a `match`.
   - `ticket_items` links a `ticket` to a `match_pair` with an explicit `display_order` (`'AB'` | `'BA'`) and `is_consistency_check` flag.
   - This separation allows cross-annotator overlap, balanced AB/BA position swapping, and hidden intra-annotator consistency checks without duplicating artifacts.
   - `users.background` (`text NOT NULL DEFAULT ''`, editable via `POST /api/admin/users` and `PATCH /api/admin/users/:id`, and **required** on self-registration `/register`) stores each user's domain expertise and background, surfaced alongside each ticket's task `domains` during match ticket assignment so admins can assign domain-relevant tickets to annotators.
   - **Invite-Gated Recruitment & Anti-Abuse (`registration_invites`, `apps/api/src/services/registration.ts`)**: Self-registration (`POST /api/auth/register`, `GET /api/auth/invites/:code`) strictly requires a server-issued invite code supporting both single-use (`max_uses = 1`, batch-creatable, auto-approve default) and cohort (`max_uses > 1`, `approval_status = 'pending'` default) links, granting only non-admin/non-manager roles (`annotator`, `reviewer`, `viewer`). Multi-registration is defended via atomic SQL `used_count < max_uses` increments, a unique `users.canonical_email` index (stripping `+tag` aliases and Gmail dots), disposable email domain blocking, sliding-window IP rate limiting (`TRUST_PROXY`), a hidden honeypot field, and Admin Pending Approvals flagging (`same_device` / `same_ip` duplicate signals without hard-blocking shared campus/office NAT). Pending/rejected accounts are rejected in both `/api/auth/login` (post-password-check) and `getUserWithRoles`.
   - **Manager Role & Batch Operations (`users.manager_id`, `registration_invites.manager_id`, `apps/api/src/routes/manager.ts`)**: Admins can assign the `manager` role and bind annotators to a manager individually (`PATCH /api/admin/users/:id`), by default on invite links (`registration_invites.manager_id`, automatically inherited on self-registration), or in bulk by invite cohort (`POST /api/admin/users/bulk-manager`). `GET /api/manager/overview` (and `/manager` SPA dashboard) strictly scopes non-admin managers to their own managed annotators, reporting per-annotator `questionsConsumed` (every submitted question across approved, rejected, submitted, and aborted tickets, counted once per ticket's latest submitted revision), ticket status counts (`approved`, `rejected`, `aborted`, `submitted`, `in_progress`), and a quick-review ticket list. Managers can blindly inspect and submit review decisions (`approved` / `rejected` / `aborted`) on submitted tickets belonging to their managed annotators even when another reviewer is assigned (while preserving self-review COI blocking and strict blind DTOs).
3. **Dual Orientation Storage on `annotations`**:
   - Every annotation stores **both** `raw_*` (Left/Right as seen on screen) and `canonical_*` (A/B mapped via `display_order`).
   - Position-bias analytics query `raw_*`; model benchmarks and inter-annotator agreement query `canonical_*`.
4. **Strict Review Separation (No Override)**:
   - Reviewers can `approved`, `rejected` (with structured item-level feedback), or `aborted` a submitted ticket revision.
   - Rejected tickets return to the original annotator and increment `ticket.revision` upon resubmission, preserving full annotation audit history.
   - Aborted tickets are permanently closed (`status = 'aborted'`, never returned to the annotator, cannot be edited/resubmitted/reassigned) and contribute nothing to benchmark rankings or admin analytics/review-approval statistics (even when `includeUnapproved=true`).
   - Only the latest `approved` revision of each ticket feeds into the official Viewer benchmark leaderboard.
5. **Server-Enforced Blindness**:
   - Annotator and Reviewer endpoints serialize strictly blinded DTOs (`leftArtifact`, `rightArtifact`) that omit `modelId`, `modelName`, `trial`, and canonical `artifact_a/b` identity. Never return raw artifact DB rows to annotation/review routes.
6. **Extensibility for Future Categories & LLM-as-a-Judge**:
   - `artifacts.preview_manifest` (JSONB) stores category-specific rendering payloads (for `slides`, ordered slide screenshot S3 keys and dimensions).
   - `apps/web/src/components/slide-viewer/` sits behind an artifact category renderer registry so `sheet` and `html` renderers can be added cleanly in Phase 2.
   - Future `judge_runs` / `judge_annotations` will share the same canonical choice and rubric dimension format so Human-vs-Judge agreement reuses `apps/api/src/services/analytics.ts`.

## 2. Design System — `nodex` (`Mono Editorial`)

`apps/web` uses the `mono-editorial` design language managed via `nodex` (`apps/web/nodex.json`).

- **Read `apps/web/docs/DESIGN.md` before modifying UI.**
- Canonical CSS tokens live in `apps/web/src/styles/nodex-tokens.css` (imported once in `apps/web/src/main.tsx`).
- `apps/web/tailwind.config.ts` maps semantic Tailwind utilities (`bg-paper`, `text-ink`, `text-muted`, `border-grid`, `rounded-card`, `rounded-pill`) directly to `var(--nx-*)`.
- **Never hardcode literal colors (hex/rgb/hsl), colored status accents, heavy shadows, or decorative gradients.** All UI states (selected, approved, rejected, flagged) remain strictly monochrome via ink/paper inversion, hairline rules (`0.7px`–`1.1px`), weight, and explicit wording.
- Installed `nodex` UI primitives and `mono-editorial/*` Recharts components live in `apps/web/src/components/nodex/`. Reuse and compose them before writing custom controls.
- Always run `pnpm lint:nodex` (`nodex lint apps/web/src --design mono-editorial`) alongside `pnpm lint` and `pnpm typecheck`.

### Bilingual i18n (`en` / `zh`)

- `apps/web/src/lib/i18n/` implements a zero-dependency, compile-time-verified bilingual UI layer supporting English (`en`) and Simplified Chinese (`zh`):
  - `en.ts` defines the canonical key set (`TranslationKey`); `zh.ts` is typed as `Record<TranslationKey, string>` so missing or drifted translation keys fail `tsc` immediately.
  - `helpers.ts` provides `{placeholder}` interpolation, locale detection (`localStorage` key `dring.locale` → browser `navigator.language` `/^zh\b/i` → `'en'`), and `translate()`.
  - `context.tsx` exports `I18nProvider` (syncs `document.documentElement.lang` and `document.title`) and `useI18n()` with typed domain formatters (`tRole`, `tTicketStatus`, `tMatchStatus`, `tMatchType`, `tCategory`, `tChoice`, `tRelativeScore`, `tRubricName`, `tRubricDimension`, `formatDateTime`).
  - `apps/web/src/components/layout/LanguageSwitcher.tsx` renders the monochrome `EN` / `中文` pill toggle in `AppShell` and `LoginPage`.
  - Keep `en.ts` and `zh.ts` in lockstep when adding UI strings; `apps/web/src/lib/i18n/i18n.test.ts` enforces key parity, non-empty values, and matching `{placeholder}` sets in Vitest.

## 3. Coding Conventions & Quality Gates

- TypeScript strict mode (`noUncheckedIndexedAccess: true`) across all packages.
- Validate all external API inputs and CLI manifests with Zod schemas from `@dring/shared`.
- Never log secrets, passwords, JWTs, or S3 secret keys.
- Use Conventional Commits (`feat(scope): ...`, `fix(scope): ...`, `chore(scope): ...`) and review staged files before committing.
- Local dev and integration testing run via Docker (`docker compose up --build` and `pnpm docker:test`).

## 4. Known Gotchas & Non-Obvious Behaviors

- **Docker S3 Dual Endpoints (`S3_ENDPOINT` vs `S3_PUBLIC_ENDPOINT`)**: Inside Docker, the API communicates with RustFS S3 at `http://s3:9000`, whereas the browser loads presigned slide image URLs from `http://localhost:9000`. `apps/api/src/services/s3.ts` maintains separate S3 clients for internal operations (`HeadObject`/`PutObject`) and browser presigned GET/PUT URL generation so AWS Signature V4 host headers match the browser's URL, and explicitly configures `requestChecksumCalculation: 'WHEN_REQUIRED'` and `responseChecksumValidation: 'WHEN_REQUIRED'` so `@aws-sdk/client-s3` v3.729+ does not bake empty-body `x-amz-checksum-crc32` query parameters into presigned PUT URLs (which RustFS, MinIO, R2, and Backblaze B2 reject on non-empty uploads). `s3.ensureBucket()` runs automatically on API startup and in the seed/test harnesses (no separate `mc` init sidecar required).
- **`@fastify/cors` v10+ Default Methods**: `@fastify/cors` defaults `methods` to `['GET', 'HEAD', 'POST']`, silently rejecting browser CORS preflights for `PUT`, `PATCH`, and `DELETE` (such as annotation autosave `PUT /api/tickets/:ticketId/items/:itemId/annotation` and admin `PATCH` routes) even though Fastify `app.inject()` integration tests bypass CORS. `apps/api/src/app.ts` explicitly sets `methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']`.
- **Tailwind CSS v3 + `nodex` `@layer components` Bridge**: `nodex` primitive stylesheets wrap rules in native CSS `@layer components`, which Tailwind v3 rejects when `@tailwind components` is not declared inside the same stylesheet. `apps/web/postcss.config.js` registers a lightweight `scopeNodexLayers()` PostCSS plugin that rewrites `@layer components` inside `src/components/nodex/**/*.css` to `@layer nx-components` before Tailwind runs. Crucially, Tailwind v3 strips its own `@tailwind base` directive and emits Preflight as **unlayered** CSS, which per the CSS Cascade Layers spec overrides every `@layer` rule (wiping out borders, fills, and padding on `.nx-btn`, `.nx-input`, `.nx-card`, etc.). `apps/web/src/index.css` therefore declares `@layer tw-base, nx-components, tw-components, tw-utilities;` and wraps `@tailwind base`, `@tailwind components`, and `@tailwind utilities` in those native CSS layers so `tw-base` (Preflight) < `nx-components` (`nodex`) < `tw-utilities` (Tailwind utility overrides).
- **Canonical Choice Mapping (`AB` vs `BA`)**: When `display_order === 'BA'`, `raw_overall_choice = 'left'` maps to `canonical_overall_choice = 'B'`, `'right'` maps to `'A'`, and relative dimension scores in `[-2, +2]` negate (`canonical = -raw`) because `-2` means "Left much better" (`A` in `AB`, `B` in `BA`).
- **Conflict-of-Interest Constraints**: The API forbids assigning an annotator two tickets from the same match that share non-consistency-check `match_pair_id`s, and forbids a reviewer from reviewing a ticket they annotated. When `tickets.reviewer_id` is assigned, non-admin reviewers only see and can inspect/review tickets assigned to them or unassigned (`reviewer_id IS NULL`), while admins retain visibility across all tickets.
- **Password Hashing (`scrypt`)**: `apps/api/src/services/password.ts` uses Node's built-in `node:crypto` `scrypt` + `timingSafeEqual` (avoiding native `argon2` C++ build incompatibilities on Alpine musl containers).
- **Shared Package Build**: When running outside Vite, rebuild `@dring/shared` (`pnpm --filter @dring/shared build`) after modifying shared schemas so `apps/api` picks up updated compiled types and exports. In Docker dev mode, `packages/shared/dist` is not bind-mounted from the host, so run `docker compose exec api pnpm --filter @dring/shared build` (and same for `web`) after changing `packages/shared/src`. `packages/shared/package.json` explicitly lists `"files": ["dist"]` so `pnpm deploy --prod --legacy` in `deploy/api.Dockerfile` includes compiled `@dring/shared` JS despite `dist/` being gitignored.
- **Production Container Runtime Config (`deploy/` & `helm/dring/`)**: `deploy/web.Dockerfile` serves the Vite SPA from `nginx:alpine` with `/docker-entrypoint.d/40-dring-runtime-config.sh` generating `/config.js` (`window.__DRING_CONFIG__`) from `DRING_API_URL` at container start (`apps/web/src/lib/runtime-config.ts` resolves runtime `/config.js` → `VITE_API_BASE_URL` → same-host `:4000`). `deploy/api.Dockerfile` runs `node dist/index.js` as non-root `node` (UID 1000), applying Drizzle migrations from `/app/drizzle`, ensuring the S3 bucket, and bootstrapping an initial admin account when `ADMIN_EMAIL` + `ADMIN_PASSWORD` are set on an empty DB. Optional `ADMIN_API_TOKEN` (>= 16 chars, checked via SHA-256 + `timingSafeEqual` on `X-API-Key` or `Authorization: Bearer`) authenticates as a service principal (`isServiceToken: true`, roles `['admin', 'viewer']`) that sets `matches.createdBy = null` and is rejected (`403`) on human annotation/review write routes. Cross-site two-domain deployments (e.g., two `*.ts.net` Tailscale hosts) require `COOKIE_SECURE=true` and `COOKIE_SAME_SITE=none`.
- **Screenshot-Only & Single-Slide Rollouts & Unified `dring` Streaming CLI (`rollout-bundle.ts`, `bundle-uploader.ts`, `dring.ts`)**: Rollout artifacts may have no `.pptx`/`.pdf` source file, no generation timestamp, and only 1 slide per rollout. `artifacts.source_s3_key` and `artifacts.source_mime_type` are nullable (Gallery falls back to downloading the slide image), `artifacts.generated_at` defaults to `NOW()`, `models` carries `alias` + `reasoning_effort`, and `tasks`/`artifacts` carry `dataset`, `task_type`, `external_id`, `job_id`, `trial_run_id`, and `handoff_matched`. `SlideDeckViewer` and `DualArtifactCompare` automatically hide multi-slide deck controls (`1 / 1`, Prev/Next, thumbnail strip, sync stepping, deck grid) when viewing single-slide artifacts and open slides in `ImageLightbox` (a full-viewport `94vw × 92vh` native `<dialog>` supporting cursor-anchored `100%`–`400%` wheel/click zoom, clamped drag pan, keyboard zoom/reset, and a Left/Right compare switcher that preserves zoom/pan crop while guarding background workspace hotkeys via `dialog[open]`), and `GET /api/artifacts` supports dataset filtering and `limit`/`offset` pagination, while `GET /api/artifacts/prompts` and `GET /api/artifacts/prompts/:promptId` power the prompt-stacked Gallery cards and per-model × per-trial detail page (presigning only the cover slide per prompt on the gallery list). Dataset ingestion is strictly dataset-agnostic inside `dring`: external scripts prepare raw data into the canonical `dring-rollout-bundle/v1` format (`packages/shared/src/rollout-bundle.ts`: `bundle.json` + self-contained NDJSON `records.jsonl` + local asset files or a zero-copy `archivePath` `.tar.gz` reference), and the unified `pnpm dring` CLI (`apps/api/src/cli/dring.ts`: `upload`, `validate`, `ingest`, `status` backed by `bundle-uploader.ts`, `tar-stream.ts`, and `progress-bar.ts`) streams records in bounded batches (`--batch-size`, default `100`) — minting fresh presigned PUT URLs per batch (`POST /api/admin/uploads/presign` with `skipIfExists: true`), uploading concurrently with SHA-256 verification and exponential-backoff retries, auto-detecting JPEG/PNG dimensions, and checkpointing via `POST /api/admin/ingest?verifyS3=false` with a live terminal progress bar.

## 5. Planned Improvements (Phase 2+)

- Category renderer plugins for `sheet` and `html` artifacts.
- Automated LLM-as-a-judge runner (`judge_runs`, `judge_annotations`) with dual `AB`/`BA` passes and Human-vs-Judge agreement metrics.
- Pluggable OAuth/OIDC SSO provider behind the auth adapter.

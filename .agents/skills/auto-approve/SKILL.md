---
name: auto-approve
description: >-
  Run two-layer (deterministic Layer-1 + blind semantic Layer-2) QA triage and
  batch auto-approval on submitted dring annotation tickets using a dedicated
  reviewer account, leaving flagged tickets and a blind human audit holdout
  untouched. Use when the user asks to auto-approve tickets, triage submitted
  reviews on a match or batch, or validate auto-approval precision and recall.
disable-model-invocation: true
---

# Auto-Approve (`dring` Two-Layer QA Workflow)

Safely auto-approve high-confidence submitted annotation tickets in any `dring`
deployment using a dedicated least-privilege `Auto Approve` reviewer account,
while leaving all flagged tickets and a stratified blind human audit holdout
untouched (`status = 'submitted'`).

**Core safety invariants:**
- **Never auto-reject or auto-abort.** Flagged (`RED`) tickets stay untouched in
  the human review queue with their existing `reviewer_id`.
- **Never bypass the REST API for writes.** All user creation, ticket
  reassignment, and review submissions go through `dring` HTTP endpoints.
- **Never run Layer 1 alone.** Always perform a blind Layer-2 semantic audit on
  every Layer-1 `GREEN` candidate before approving.
- **Never skip user confirmation.** Present the dry-run counts and holdout plan
  and wait for explicit confirmation before passing `--execute`.
- **Never log or commit secrets** (`ADMIN_API_TOKEN`, `DATABASE_URL`, passwords,
  or session cookies).

## Prerequisites

Target environment configuration (via shell env or an `--env-file` such as `.env`):

| Variable | Required For | Purpose |
| --- | --- | --- |
| `DRING_API_URL` | Execute | Base URL of the `dring` API (default `http://localhost:4000`) |
| `ADMIN_API_TOKEN` | Execute | Admin service token (`X-API-Key`) for listing/creating users and reassigning `reviewerId` |
| `AUTO_APPROVE_EMAIL` | Execute | Dedicated reviewer email (default `auto-approve@dring.internal`) |
| `AUTO_APPROVE_PASSWORD` | Execute | Password for `AUTO_APPROVE_EMAIL` (required if the account already exists; auto-generated if creating a new account) |
| `DATABASE_URL` | Layer-1 (direct) | Read-only Postgres connection string (or use `--print-sql` + `--input <rows.json>` if querying Postgres indirectly) |

## Workflow Checklist

Copy and track progress for each run:

```
Auto-Approve Progress:
- [ ] Step 1: Identify target match IDs and cohort profile
- [ ] Step 2: Run deterministic Layer-1 triage (read-only)
- [ ] Step 3: Perform blind Layer-2 semantic audit on all CAND-XX items
- [ ] Step 4: Dry-run execution plan with blind human audit holdout
- [ ] Step 5: Confirm with user, then execute via REST API
- [ ] Step 6: Verify final match status counts and save audit manifest
```

### Step 1: Identify Target Matches & Cohort Profile

List matches via `GET $DRING_API_URL/api/admin/matches` (header `X-API-Key: $ADMIN_API_TOKEN`) and check each match's `splitConfig` (`overlapCount`, `ticketSize`, `intraRepeatRatio`, `consistencyCheckScope`) and tickets-per-annotator count.

Choose the matching profile (full details in [reference.md](reference.md)):

| Cohort Profile | Typical Config | Recommended Flags |
| --- | --- | --- |
| **High-overlap calibration** | `overlapCount >= 6`, `>= 4` tickets/annotator | Default (`--cal-min-swaps 4`) |
| **Small-history / trial batch** | `1–2` tickets/annotator | `--disable-annotator-cal` (add `--require-4dims` only if rubric mandates explicit 4-dimension essays) |
| **Low-overlap production** | `overlapCount <= 4` or `cross_ticket` swaps | `--calibration-matches <cal-match-ids>` so annotator trust comes from prior calibration waves |

### Step 2: Run Layer-1 Deterministic Triage (Read-Only)

Run `scripts/layer1-triage.mjs` from the repo root. It never writes to Postgres and never reads review decisions into the Layer-2 packet.

**Direct Postgres mode (`DATABASE_URL` in env or `--env-file`):**
```bash
node .agents/skills/auto-approve/scripts/layer1-triage.mjs \
  --matches <match-id-1,match-id-2> \
  --env-file .env \
  --out /tmp/dring-auto-approve
```

**Indirect DB mode (no direct `DATABASE_URL` from local shell):**
```bash
# 1. Print the read-only SQL query and run it through your DB access method, saving JSON rows
node .agents/skills/auto-approve/scripts/layer1-triage.mjs \
  --matches <match-id-1,match-id-2> \
  --print-sql

# 2. Run Layer-1 triage locally from the exported JSON rows (zero DB driver needed)
node .agents/skills/auto-approve/scripts/layer1-triage.mjs \
  --input /tmp/exported-rows.json \
  --out /tmp/dring-auto-approve
```

Outputs written to `--out`:
- `triage.json`: Full per-ticket L1 signals, summary counts, and `CAND-XX -> ticketId` map.
- `l2-audit-packet.txt`: Strictly anonymized `CAND-01`..`CAND-N` payloads (prompts, choices, raw/canonical dims, notes, dwell times, bigram Jaccard, swap dim flips) for blind Layer-2 inspection.

### Step 3: Perform Blind Layer-2 Semantic Audit

Read **every** `CAND-XX` entry in `/tmp/dring-auto-approve/l2-audit-packet.txt` in full (chunking reads if large so nothing is truncated). Do **not** inspect `triage.json`'s annotator/ticket identities until your Layer-2 decisions are finalized.

Demote a candidate `GREEN -> RED` if **any** item exhibits:
1. **Swap dimension contradiction**: `swapDimFlips > 0` or an unexplained opposite-sign jump (e.g. `0 -> +2`) on the repeat pair.
2. **Note ↔ choice direction contradiction**: Note argues Left is better while `raw=right` (or vice versa), or `both_bad` misused for a `tie` when notes praise both slides.
3. **Note ↔ dimension contradiction**: Scored dimension favors one side (e.g. `content:+2` or `layout:-1`) while the note says both are equal, favors the opposite side, or omits that dimension entirely.
4. **Prompt / cross-item mismatch**: Note references content copied from a different slide/prompt or describes a completely wrong slide topic.
5. **Thin boilerplate / high template reuse**: Generic filler with zero slide-specific details, truncated mid-sentence notes, or high non-swap `maxJac >= 0.35` with repetitive canned text.
6. *(Long-form rubric trials only)* Missing explicit 4-dimension Left-vs-Right comparative breakdown.

Record your finalized demotions as a JSON map (e.g. `/tmp/dring-auto-approve/l2-demotions.json`):
```json
{
  "CAND-05": "Item [3] pasted note from item [2] + visual dim contradiction",
  "CAND-12": "High template reuse (maxJac=0.42) with generic boilerplate"
}
```

### Step 4: Dry-Run Execution Plan (With Blind Audit Holdout)

Always run `scripts/execute-approvals.mjs` **without `--execute`** first. Keep a **10–15% stratified blind audit holdout** (`--holdout-pct 15`, balanced across matches and distinct annotators) so human reviewers can measure the real false-approval rate:

```bash
node .agents/skills/auto-approve/scripts/execute-approvals.mjs \
  --triage /tmp/dring-auto-approve/triage.json \
  --demotions /tmp/dring-auto-approve/l2-demotions.json \
  --holdout-pct 15 \
  --api-url "$DRING_API_URL" \
  --env-file .env
```

Review the printed dry-run summary with the user:
- Total `submitted` tickets triaged
- `L1` rejected count (by primary trigger) and `L2` demoted count (with per-ticket reasons)
- Final `GREEN` count split into **Auto-Approve** vs **Blind Holdout** (left untouched)
- Sample `summaryComment` audit stamp

### Step 5: Execute Batch Auto-Approval

Only after explicit user approval, re-run with `--execute` and `--audit-out`:

```bash
node .agents/skills/auto-approve/scripts/execute-approvals.mjs \
  --triage /tmp/dring-auto-approve/triage.json \
  --demotions /tmp/dring-auto-approve/l2-demotions.json \
  --holdout-pct 15 \
  --api-url "$DRING_API_URL" \
  --env-file .env \
  --audit-out /tmp/dring-auto-approve/audit-manifest.json \
  --execute
```

What `--execute` does per ticket:
1. Ensures `AUTO_APPROVE_EMAIL` exists with role `['reviewer']` only (creating via `POST /api/admin/users` if absent), then logs in via `POST /api/auth/login` and verifies `GET /api/auth/me`.
2. Reassigns `reviewerId` to `Auto Approve` via `PATCH /api/admin/tickets/:id/assign` (preserving `annotatorId`).
3. Verifies `ticket.status === 'submitted'` and `ticket.revision === expectedRevision` (race-condition guard against concurrent human review); if changed, restores `prevReviewerId` and skips.
4. Submits `{ decision: 'approved', summaryComment, itemFeedback: {} }` via `POST /api/reviews/tickets/:id`; on any error, restores `prevReviewerId` so no ticket is left orphaned.

### Step 6: Post-Run Verification & Reporting

1. Verify match ticket status counts via `GET $DRING_API_URL/api/admin/matches/:matchId` (header `X-API-Key: $ADMIN_API_TOKEN`).
2. Confirm every holdout ticket remains `status = 'submitted'` with its original reviewer.
3. Clean up temporary `/tmp/dring-auto-approve/` scratch files once the user has the report (keep or hand off `audit-manifest.json` if tracking holdout audit accuracy later).
4. Report: `Auto Approve` account ID, approved count per match, untouched queue count (`RED` + holdout), and the table of holdout ticket IDs/links so false-approval rate can be measured after human review.

## Additional Resources

- Exact Layer-1 thresholds, Layer-2 audit examples, blind validation benchmarks, and `dring` API gotchas: [reference.md](reference.md)

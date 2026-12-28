# Auto-Approve Reference Specification

Detailed rule definitions, cohort tuning profiles, validation benchmarks, and
`dring`-specific behaviors backing `SKILL.md`.

## 1. Layer-1 Deterministic Rules (`scripts/layer1-triage.mjs`)

Every candidate ticket must satisfy **all** ticket-level rules to pass Layer 1:

| # | Rule | Failure Condition (`RED`) | Rationale |
| --- | --- | --- | --- |
| 1 | First revision only | `ticket.revision !== 1` | Resubmitted tickets were previously rejected by a human and must be human-rechecked |
| 2 | Swap consistency | Any repeated `match_pair_id` has differing `canonical_overall_choice` | Direct intra-annotator reliability failure |
| 3 | Dimension ↔ choice hard contradiction | `raw='left'` & `sum(rawDims) > 0`; `raw='right'` & `sum(rawDims) < 0`; `raw='tie'` & `abs(sum(rawDims)) >= 3`; or decisive `left`/`right` with all 4 dims `= 0` | Mechanical scoring error or polarity confusion |
| 4 | Minimum first-view dwell time | First appearance of any `match_pair_id` in the ticket has `time_spent_ms < 20000` (20s, configurable via `--min-first-view-sec`) | Speeding / blind clicking. **Always key on first appearance of `match_pair_id`**, not `!is_consistency_check`, because splitters may place `is_consistency_check=true` before `false` |
| 5 | Minimum note length & cross-pair dedup | Any item note `< 10` chars (`--min-note-len`), OR identical normalized note reused across `>= 2` distinct `match_pair_id`s by the same annotator | Prevents copy-paste spam across unrelated pairs while allowing copy-paste on true swap repeats |
| 6 | Peer consensus | Any strong-peer miss (disagreeing with `>= 75%` of `>= 2` peers on a pair), OR ticket unique-mode peer agreement `< 50%` when `>= 3` peer-evaluated base items | Catches inverted preferences and outlier judgments |
| 7 | Annotator calibration trust *(optional)* | Annotator swap consistency `< 100%`, swap count `< --cal-min-swaps` (default `4`), or strong-peer agreement `< 75%` (`--cal-min-strong-pct`) across `--calibration-matches` | Prevents approving tickets from unreliable annotators when sufficient history exists |
| 8 | 4-dim rubric coverage *(opt-in `--require-4dims`)* | Any item note omits keywords for one of the 4 slides rubric dimensions (`视觉/美学`, `布局/层级`, `内容/忠实`, `连贯/节奏`) | Use **only** for long-form trial rubrics that explicitly mandate 4-dimension essays |

### Peer Pool Construction
- Peer votes are built across all complete non-draft tickets in `status IN ('submitted', 'in_review', 'approved')` within the target matches (excluding `aborted` and incomplete drafts).
- Each annotator contributes **at most 1 vote per `match_pair_id`** (from their first view) so swap repeats never double-count.
- Leave-one-out: when scoring a ticket, the ticket's own annotator is always excluded from the peer count for that pair.

## 2. Layer-2 Blind Semantic Audit Rubric

Layer 1 catches mechanical and peer-outlier failures, but misses text-level
defects (~22% false approval rate with L1 alone in blind validation). Layer 2
inspects anonymized `CAND-XX` payloads with `task.title`, `prompt_text`, raw and
canonical choices/dimensions, dwell times, non-swap character-bigram Jaccard
(`maxJac`, `avgJac`), and `swapDimFlips`.

### Demote (`GREEN -> RED`) Triggers
- **Copy-paste across different slides**: Note references entities, numbers, or
  titles belonging to a different item in the ticket.
- **Note ↔ choice inversion**: Note explicitly concludes the opposite side won,
  or selects `both_bad` while praising both slides as balanced/usable (misusing
  `both_bad` for `tie`).
- **Note ↔ dimension contradiction**: A non-zero dimension score contradicts the
  written critique (e.g., `content:+2` while writing *"both sides match the
  prompt equally"*), or scored dimensions go completely unexplained.
- **Unexplained swap dimension drift**: `swapDimFlips > 0` or a large opposite-
  direction jump (`0 -> +2`) between the first view and the swap repeat.
- **Generic boilerplate / thin rationale**: Canned templates (`maxJac >= 0.35`)
  lacking any slide-specific observations, or truncated mid-sentence notes.

### Acceptable Minor Quirks (Keep `GREEN`)
- A single leftover `左`/`右` typo inside the swap repeat (`(SWAP)`) item when
  all base items are specific, accurate, and dimension-consistent and canonical
  choices/dimensions match cleanly.
- Concise single-sentence notes in production batches whose rubric expects brief
  justifications (as long as they are specific to the slide and consistent with
  the choice and dimension scores).

### Known Ceiling of Text-Only Layer 2
Text-only Layer 2 cannot inspect slide pixels. Pure **visual hallucinations**
(an annotator claiming a slide lacks text or arrows that are actually rendered)
require either a vision-capable (VLM) check against slide screenshots or human
spot-checking via the blind audit holdout.

## 3. Cohort Profiles

| Cohort Type | When to Use | Layer-1 Settings | Layer-2 Focus |
| --- | --- | --- | --- |
| **High-overlap calibration** | `overlapCount >= 6`, `>= 4` tickets/annotator | Default (`--cal-min-swaps 4`, `--cal-min-strong-pct 75`) | Note↔choice/dim consistency, boilerplate, prompt relevance |
| **Low-history cohort (1–2 tickets/annotator)** | Recruitment trials or single-ticket waves | `--disable-annotator-cal` (1–2 tickets have too few strong-peer items for stable `annStrong`, causing high FN with zero FP reduction) | Same as above; add `--require-4dims` only if reviewers grade 4-dim essay structure |
| **Low-overlap production (`overlapCount <= 4`)** | Large evaluation waves (often `cross_ticket` swaps) | Pass `--calibration-matches <prior-cal-match-ids>` so annotator trust comes from high-overlap calibration rather than noisy 2-peer pairs | Higher scrutiny on template reuse and specificity, plus 15–20% blind human holdout |

## 4. Empirical Blind Validation Benchmark

Validated double-blind on an external calibration cohort (`N = 84` `rev 1` human
reviews: `57` approved, `27` rejected/aborted; 2 tickets/annotator):

| Configuration | Coverage | Precision (Safe %) | False Approval Rate (FDR) | Bad-Ticket Catch Rate (TNR) |
| --- | ---: | ---: | ---: | ---: |
| L1 Ticket-Only | 48.8% | 78.0% | 22.0% | 66.7% (18/27) |
| L1 Ticket + Blind L2 | 34.5% | **89.7%** | **10.3%** | **88.9% (24/27)** |

Adding blind Layer 2 cut false approvals by **67%** (`9 -> 3`), and every true-
negative L2 demotion matched the human reviewer's exact item-level defect.

## 5. Audit Comment Specification

`scripts/execute-approvals.mjs` stamps every approval into `ticket_reviews.summary_comment`:

```text
[auto-approve v1 | L1+L2] swap=1/1 | peer=4/4 | strong=2/2 | med1st=142s | min1st=68s | calStrong=89% | L2=pass
```

This makes auto-approved reviews self-documenting in `ReviewInspectPage`,
`/manager`, and `/admin`, and trivially queryable or revertible via
`WHERE ticket_reviews.reviewer_id = <auto-approve-user-id>`.

## 6. `dring` API & Architecture Gotchas

- **Service tokens cannot submit reviews**: `POST /api/reviews/tickets/:id`
  returns `403` when authenticated with `ADMIN_API_TOKEN`. The script therefore
  uses `ADMIN_API_TOKEN` only for `/api/admin/*` routes and logs in with a
  session cookie as the dedicated `Auto Approve` `['reviewer']` user to submit
  approvals.
- **Reviewer assignment lock**: `POST /api/reviews/tickets/:id` blocks a plain
  `['reviewer']` user with `403` (`assigned_to_other`) when `tickets.reviewer_id`
  is set to another user. `execute-approvals.mjs` solves this with least
  privilege by reassigning **only** the approved `GREEN` tickets via
  `PATCH /api/admin/tickets/:id/assign` right before calling `POST /api/reviews/tickets/:id`,
  leaving all `RED` and holdout tickets assigned to their original human reviewer.
- **Manager visibility preserved**: Users with the `manager` role over an
  annotator can still see and inspect tickets approved by `Auto Approve` from
  `/manager` even though `tickets.reviewer_id` changed to `Auto Approve`.
- **`itemFeedback` schema**: `SubmitReviewRequestSchema` expects `itemFeedback`
  as a record (`{}`), not an array (`[]`).
- **Analytics approval rate**: `GET /api/admin/analytics` aggregates all
  non-aborted `ticket_reviews` rows, so auto-approvals count toward headline
  `approvedReviews` / `approvalRate` (still cleanly separable by `reviewer_id`).
- **Benchmark inclusion**: Official benchmark rankings read only the latest
  `approved` revision of each ticket, so auto-approved tickets flow into the
  leaderboard automatically.

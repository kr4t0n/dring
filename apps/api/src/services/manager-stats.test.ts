import { ManagerOverviewQuerySchema } from '@dring/shared';
import { describe, expect, it } from 'vitest';
import type { ComparisonRecord } from './analytics.js';
import { buildManagerOverview, computeScopedAnnotatorQuality } from './manager-stats.js';

describe('buildManagerOverview', () => {
  const manager = { id: 'mgr-1' };

  it('counts every submitted question across approved, rejected, submitted, and aborted tickets without double-counting revisions', () => {
    const now = new Date('2026-12-25T10:00:00Z');
    const earlier = new Date('2026-12-25T09:00:00Z');

    const result = buildManagerOverview({
      caller: manager,
      annotators: [
        {
          id: 'ann-1',
          name: 'Alice',
          email: 'alice@example.com',
          background: 'Tech',
          inviteLabel: 'recruit batch Q1',
          managers: [{ id: 'mgr-1', name: 'Hebin' }],
          isActive: true,
        },
        {
          id: 'ann-2',
          name: 'Bob',
          email: 'bob@example.com',
          background: 'Finance',
          inviteLabel: 'recruit batch Q1',
          managers: [
            { id: 'mgr-1', name: 'Hebin' },
            { id: 'mgr-2', name: 'Director' },
          ],
          isActive: true,
        },
      ],
      tickets: [
        // Approved rev 2 ticket (5 questions): rev 1 & rev 2 both exist; must only count 5!
        {
          id: 'tk-1',
          matchId: 'm-1',
          matchName: 'Wave 1',
          sequenceNumber: 1,
          status: 'approved',
          revision: 2,
          annotatorId: 'ann-1',
          reviewerId: 'rev-1',
          reviewerName: 'Shiyuan',
          assignedAt: earlier,
          submittedAt: now,
          reviewedAt: now,
        },
        // Rejected ticket at rev 2 (rev 1 was submitted with 5 questions, rev 2 has 5 drafts)
        {
          id: 'tk-2',
          matchId: 'm-1',
          matchName: 'Wave 1',
          sequenceNumber: 2,
          status: 'rejected',
          revision: 2,
          annotatorId: 'ann-1',
          reviewerId: 'rev-1',
          reviewerName: 'Shiyuan',
          assignedAt: earlier,
          submittedAt: earlier,
          reviewedAt: now,
        },
        // Aborted ticket at rev 1 (5 submitted questions)
        {
          id: 'tk-3',
          matchId: 'm-1',
          matchName: 'Wave 1',
          sequenceNumber: 3,
          status: 'aborted',
          revision: 1,
          annotatorId: 'ann-2',
          reviewerId: 'rev-1',
          reviewerName: 'Shiyuan',
          assignedAt: earlier,
          submittedAt: earlier,
          reviewedAt: now,
        },
        // In-progress ticket (2 drafts saved, 0 submitted)
        {
          id: 'tk-4',
          matchId: 'm-1',
          matchName: 'Wave 1',
          sequenceNumber: 4,
          status: 'in_progress',
          revision: 1,
          annotatorId: 'ann-2',
          reviewerId: null,
          reviewerName: null,
          assignedAt: earlier,
          submittedAt: null,
          reviewedAt: null,
        },
        // Submitted ticket awaiting review
        {
          id: 'tk-5',
          matchId: 'm-1',
          matchName: 'Wave 1',
          sequenceNumber: 5,
          status: 'submitted',
          revision: 1,
          annotatorId: 'ann-2',
          reviewerId: 'rev-1',
          reviewerName: 'Shiyuan',
          assignedAt: earlier,
          submittedAt: now,
          reviewedAt: null,
        },
      ],
      itemCountsByTicket: new Map([
        ['tk-1', 5],
        ['tk-2', 5],
        ['tk-3', 5],
        ['tk-4', 5],
        ['tk-5', 5],
      ]),
      annotations: [
        // tk-1 rev 1 (old) & rev 2 (current approved)
        ...Array.from({ length: 5 }, () => ({
          ticketId: 'tk-1',
          revision: 1,
          rawOverallChoice: 'left' as const,
          timeSpentMs: 10_000,
          isDraft: false,
        })),
        ...Array.from({ length: 5 }, () => ({
          ticketId: 'tk-1',
          revision: 2,
          rawOverallChoice: 'left' as const,
          timeSpentMs: 20_000,
          isDraft: false,
        })),
        // tk-2 rev 1 (submitted before rejection) & rev 2 (carried-forward drafts)
        ...Array.from({ length: 5 }, () => ({
          ticketId: 'tk-2',
          revision: 1,
          rawOverallChoice: 'right' as const,
          timeSpentMs: 30_000,
          isDraft: false,
        })),
        ...Array.from({ length: 5 }, () => ({
          ticketId: 'tk-2',
          revision: 2,
          rawOverallChoice: 'right' as const,
          timeSpentMs: 30_000,
          isDraft: true,
        })),
        // tk-3 rev 1 (aborted)
        ...Array.from({ length: 5 }, () => ({
          ticketId: 'tk-3',
          revision: 1,
          rawOverallChoice: 'tie' as const,
          timeSpentMs: 15_000,
          isDraft: false,
        })),
        // tk-4 rev 1 (in progress drafts)
        ...Array.from({ length: 2 }, () => ({
          ticketId: 'tk-4',
          revision: 1,
          rawOverallChoice: 'left' as const,
          timeSpentMs: 12_000,
          isDraft: true,
        })),
        // tk-5 rev 1 (submitted awaiting review)
        ...Array.from({ length: 5 }, () => ({
          ticketId: 'tk-5',
          revision: 1,
          rawOverallChoice: 'right' as const,
          timeSpentMs: 25_000,
          isDraft: false,
        })),
      ],
    });

    // Summary checks
    expect(result.summary.managedAnnotators).toBe(2);
    expect(result.summary.activeAnnotators).toBe(2);
    expect(result.summary.questionsAssigned).toBe(25);
    // 5 (tk-1 approved) + 5 (tk-2 rejected rev1) + 5 (tk-3 aborted) + 5 (tk-5 submitted) = 20
    expect(result.summary.questionsConsumed).toBe(20);
    expect(result.summary.questionsApproved).toBe(5);
    expect(result.summary.questionsAborted).toBe(5);
    expect(result.summary.questionsDraft).toBe(2);
    // Approval rate = 1 approved / (1 approved + 1 rejected) = 50% (aborted excluded)
    expect(result.summary.approvalRate).toBe(50);

    // Per-annotator checks
    const alice = result.annotators.find((a) => a.id === 'ann-1')!;
    expect(alice.questionsConsumed).toBe(10);
    expect(alice.questionsApproved).toBe(5);
    expect(alice.tickets.approved).toBe(1);
    expect(alice.tickets.rejected).toBe(1);
    expect(alice.leftRightRatio).toEqual({ left: 5, right: 5, other: 0 });

    const bob = result.annotators.find((a) => a.id === 'ann-2')!;
    expect(bob.questionsConsumed).toBe(10);
    expect(bob.questionsAborted).toBe(5);
    expect(bob.questionsDraft).toBe(2);
    expect(bob.tickets.submitted).toBe(1);
    expect(bob.tickets.aborted).toBe(1);
    expect(bob.tickets.in_progress).toBe(1);

    // Submitted ticket should be prioritized first and marked canSubmitReview=true
    expect(result.tickets[0]!.id).toBe('tk-5');
    expect(result.tickets[0]!.canSubmitReview).toBe(true);
    expect(result.tickets.find((t) => t.id === 'tk-1')!.canSubmitReview).toBe(false);
    expect(result.summary.ticketCounts.dropped).toBe(0);
  });

  it('tracks dropped tickets separately without counting them as consumed, draft, or reviewable', () => {
    const now = new Date('2026-12-29T12:00:00Z');
    const result = buildManagerOverview({
      caller: manager,
      annotators: [
        {
          id: 'ann-1',
          name: 'Alice',
          email: 'alice@example.com',
          background: 'Tech',
          inviteLabel: null,
          managers: [{ id: 'mgr-1', name: 'Hebin' }],
          isActive: true,
        },
      ],
      tickets: [
        {
          id: 'tk-dropped',
          matchId: 'm-1',
          matchName: 'Expired Wave',
          sequenceNumber: 1,
          status: 'dropped',
          revision: 1,
          annotatorId: 'ann-1',
          reviewerId: null,
          reviewerName: null,
          assignedAt: now,
          submittedAt: null,
          reviewedAt: null,
        },
      ],
      itemCountsByTicket: new Map([['tk-dropped', 5]]),
      annotations: [
        {
          ticketId: 'tk-dropped',
          revision: 1,
          rawOverallChoice: 'left',
          timeSpentMs: 12_000,
          isDraft: true,
        },
      ],
    });

    expect(result.summary.ticketCounts.dropped).toBe(1);
    expect(result.summary.questionsConsumed).toBe(0);
    expect(result.summary.questionsDraft).toBe(0);
    expect(result.summary.approvalRate).toBeNull();
    expect(result.tickets[0]!.canSubmitReview).toBe(false);
  });
});

function makeComparison(overrides: Partial<ComparisonRecord>): ComparisonRecord {
  return {
    matchId: 'm-1',
    matchName: 'Wave 1',
    matchPairId: 'pair-1',
    ticketId: 'tk-1',
    ticketItemId: 'item-1',
    annotatorId: 'ann-1',
    annotatorName: 'Alice',
    domain: 'Tech',
    modelAId: 'model-a',
    modelAName: 'Model A',
    trialA: 1,
    modelBId: 'model-b',
    modelBName: 'Model B',
    trialB: 1,
    displayOrder: 'AB',
    isConsistencyCheck: false,
    rawOverallChoice: 'left',
    canonicalOverallChoice: 'A',
    canonicalDimensionScores: {},
    timeSpentMs: 45_000,
    noteLength: 80,
    ...overrides,
  };
}

describe('computeScopedAnnotatorQuality', () => {
  it('preserves leave-one-out peer consensus against outside peers without leaking outside annotators', () => {
    const comparisons: ComparisonRecord[] = [];
    // 5 overlapped pairs rated by managed annotator (ann-1) + two outside peers (peer-2, peer-3).
    // Outside peers both vote A on all 5 pairs; ann-1 votes B on 4 and A on 1 => 20% consensus => low_consensus.
    for (let i = 1; i <= 5; i += 1) {
      const pairId = `pair-${i}`;
      comparisons.push(
        makeComparison({
          matchPairId: pairId,
          ticketId: 'tk-ann-1',
          ticketItemId: `item-ann1-${i}`,
          annotatorId: 'ann-1',
          annotatorName: 'Alice (Managed)',
          rawOverallChoice: i === 1 ? 'left' : 'right',
          canonicalOverallChoice: i === 1 ? 'A' : 'B',
        }),
        makeComparison({
          matchPairId: pairId,
          ticketId: 'tk-peer-2',
          ticketItemId: `item-peer2-${i}`,
          annotatorId: 'peer-2',
          annotatorName: 'External Peer 2',
          rawOverallChoice: 'left',
          canonicalOverallChoice: 'A',
        }),
        makeComparison({
          matchPairId: pairId,
          ticketId: 'tk-peer-3',
          ticketItemId: `item-peer3-${i}`,
          annotatorId: 'peer-3',
          annotatorName: 'External Peer 3',
          rawOverallChoice: 'left',
          canonicalOverallChoice: 'A',
        }),
      );
    }

    const scoped = computeScopedAnnotatorQuality(comparisons, new Set(['ann-1']));
    expect(scoped).toHaveLength(1);
    expect(scoped[0]!.annotatorId).toBe('ann-1');
    expect(scoped[0]!.consensusAgreed).toBe(1);
    expect(scoped[0]!.consensusTotal).toBe(5);
    expect(scoped[0]!.consensusRate).toBe(20);
    expect(scoped[0]!.flags).toContain('low_consensus');
  });

  it('returns an empty list when the allowed annotator set or comparisons are empty', () => {
    expect(computeScopedAnnotatorQuality([], new Set(['ann-1']))).toEqual([]);
    expect(computeScopedAnnotatorQuality([makeComparison({})], new Set())).toEqual([]);
  });
});

describe('ManagerOverviewQuerySchema', () => {
  it('defaults includeUnapproved to true and parses string boolean query values accurately', () => {
    expect(ManagerOverviewQuerySchema.parse({}).includeUnapproved).toBe(true);
    expect(ManagerOverviewQuerySchema.parse({ includeUnapproved: 'true' }).includeUnapproved).toBe(
      true,
    );
    expect(ManagerOverviewQuerySchema.parse({ includeUnapproved: 'false' }).includeUnapproved).toBe(
      false,
    );
    expect(ManagerOverviewQuerySchema.parse({ includeUnapproved: '0' }).includeUnapproved).toBe(
      false,
    );
  });
});

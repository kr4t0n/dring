import { describe, expect, it } from 'vitest';
import {
  computeAnnotatorQuality,
  computeChoiceBreakdown,
  computeCohensKappa,
  computeContestedPairs,
  computeDimensionProfiles,
  computeDurationStats,
  computeFleissKappa,
  computeInterAnnotatorAgreement,
  computeKrippendorffAlpha,
  computeMatchHealthSummaries,
  computeModelLeaderboard,
  computePositionBias,
  computeSwapConsistency,
  computeWinRateMatrix,
  sortPairAnnotations,
  summarizePairAnnotations,
  type ComparisonRecord,
} from './analytics.js';

function makeRecord(overrides: Partial<ComparisonRecord>): ComparisonRecord {
  return {
    matchId: 'match-1',
    matchName: 'Match 1',
    matchPairId: 'pair-1',
    ticketId: 'ticket-1',
    ticketItemId: 'item-1',
    annotatorId: 'ann-1',
    annotatorName: 'Maya',
    domain: 'marketing',
    modelAId: 'm-a',
    modelAName: 'Atelier',
    trialA: 1,
    modelBId: 'm-b',
    modelBName: 'DeckCraft',
    trialB: 1,
    displayOrder: 'AB',
    isConsistencyCheck: false,
    rawOverallChoice: 'left',
    canonicalOverallChoice: 'A',
    canonicalDimensionScores: { visual_aesthetics: -2, layout_hierarchy: -1 },
    timeSpentMs: 25_000,
    ...overrides,
  };
}

describe('Bradley-Terry Elo leaderboard & win matrix', () => {
  it('ranks stronger models higher with sensible 95% bootstrap CIs', () => {
    const records: ComparisonRecord[] = [];
    // Atelier beats Prism 8-2, Prism beats DeckCraft 8-2, Atelier beats DeckCraft 9-1
    for (let i = 0; i < 10; i++) {
      records.push(
        makeRecord({
          matchPairId: `ap-${i}`,
          modelAId: 'm-atelier',
          modelAName: 'Atelier',
          modelBId: 'm-prism',
          modelBName: 'Prism',
          canonicalOverallChoice: i < 8 ? 'A' : 'B',
        }),
        makeRecord({
          matchPairId: `pd-${i}`,
          modelAId: 'm-prism',
          modelAName: 'Prism',
          modelBId: 'm-deck',
          modelBName: 'DeckCraft',
          canonicalOverallChoice: i < 8 ? 'A' : 'B',
        }),
        makeRecord({
          matchPairId: `ad-${i}`,
          modelAId: 'm-atelier',
          modelAName: 'Atelier',
          modelBId: 'm-deck',
          modelBName: 'DeckCraft',
          canonicalOverallChoice: i < 9 ? 'A' : 'B',
        }),
      );
    }

    const leaderboard = computeModelLeaderboard(records, { bootstrapSamples: 100, seed: 7 });
    expect(leaderboard.map((r) => r.modelName)).toEqual(['Atelier', 'Prism', 'DeckCraft']);
    expect(leaderboard[0]!.elo).toBeGreaterThan(leaderboard[1]!.elo);
    expect(leaderboard[1]!.elo).toBeGreaterThan(leaderboard[2]!.elo);
    for (const row of leaderboard) {
      expect(row.ciLow).toBeLessThanOrEqual(row.elo);
      expect(row.ciHigh).toBeGreaterThanOrEqual(row.elo);
    }

    const matrix = computeWinRateMatrix(records, leaderboard.map((r) => r.modelName));
    expect(matrix.matrix[0]![0]).toBeNull();
    expect(matrix.matrix[0]![1]).toBe(80);
    expect(matrix.matrix[1]![0]).toBe(20);
    expect(matrix.matrix[0]![2]).toBe(90);
  });

  it('computes per-dimension profiles accurately', () => {
    const records = [
      makeRecord({
        modelAId: 'm1',
        modelAName: 'Alpha',
        modelBId: 'm2',
        modelBName: 'Beta',
        canonicalDimensionScores: { visual_aesthetics: -2, layout_hierarchy: 0 },
      }),
      makeRecord({
        modelAId: 'm1',
        modelAName: 'Alpha',
        modelBId: 'm2',
        modelBName: 'Beta',
        canonicalDimensionScores: { visual_aesthetics: -1, layout_hierarchy: 1 },
      }),
    ];
    const profiles = computeDimensionProfiles(records, ['visual_aesthetics', 'layout_hierarchy']);
    const alpha = profiles.find((p) => p.modelName === 'Alpha')!;
    const beta = profiles.find((p) => p.modelName === 'Beta')!;
    expect(alpha.scores.visual_aesthetics).toBe(100);
    expect(beta.scores.visual_aesthetics).toBe(0);
    expect(alpha.scores.layout_hierarchy).toBe(25);
    expect(beta.scores.layout_hierarchy).toBe(75);
  });
});

describe('Inter-annotator agreement metrics', () => {
  it('returns 1.0 for perfect agreement and 0 / negative for chance or disagreement', () => {
    expect(
      computeCohensKappa([
        ['A', 'A'],
        ['B', 'B'],
        ['A', 'A'],
        ['tie', 'tie'],
      ]),
    ).toBe(1);

    expect(
      computeCohensKappa([
        ['A', 'B'],
        ['B', 'A'],
        ['A', 'B'],
        ['B', 'A'],
      ]),
    ).toBe(-1);

    expect(
      computeFleissKappa([
        ['A', 'A'],
        ['B', 'B'],
        ['tie', 'tie'],
      ]),
    ).toBe(1);

    expect(
      computeKrippendorffAlpha<string>(
        [
          ['A', 'A'],
          ['B', 'B'],
          ['A', 'A'],
        ],
        (a, b) => (a === b ? 0 : 1),
      ),
    ).toBe(1);
  });

  it('computes cross-annotator overlap, ordinal dimension alpha, swap consistency, and position bias', () => {
    const records: ComparisonRecord[] = [
      // Pair 1 rated by Maya & Noah (agree on A)
      makeRecord({
        matchPairId: 'p1',
        ticketId: 't1',
        annotatorId: 'a1',
        annotatorName: 'Maya',
        displayOrder: 'AB',
        rawOverallChoice: 'left',
        canonicalOverallChoice: 'A',
        canonicalDimensionScores: { visual_aesthetics: -2 },
      }),
      makeRecord({
        matchPairId: 'p1',
        ticketId: 't2',
        annotatorId: 'a2',
        annotatorName: 'Noah',
        displayOrder: 'BA',
        rawOverallChoice: 'right',
        canonicalOverallChoice: 'A',
        canonicalDimensionScores: { visual_aesthetics: -2 },
      }),
      // Pair 2 rated by Maya & Noah (agree on B)
      makeRecord({
        matchPairId: 'p2',
        ticketId: 't1',
        annotatorId: 'a1',
        annotatorName: 'Maya',
        displayOrder: 'AB',
        rawOverallChoice: 'right',
        canonicalOverallChoice: 'B',
        canonicalDimensionScores: { visual_aesthetics: 2 },
      }),
      makeRecord({
        matchPairId: 'p2',
        ticketId: 't2',
        annotatorId: 'a2',
        annotatorName: 'Noah',
        displayOrder: 'BA',
        rawOverallChoice: 'left',
        canonicalOverallChoice: 'B',
        canonicalDimensionScores: { visual_aesthetics: 1 },
      }),
      // Consistency check inside Maya's ticket t1 for p1 (swapped BA, consistent A!)
      makeRecord({
        matchPairId: 'p1',
        ticketId: 't1',
        ticketItemId: 'item-check',
        annotatorId: 'a1',
        annotatorName: 'Maya',
        displayOrder: 'BA',
        isConsistencyCheck: true,
        rawOverallChoice: 'right',
        canonicalOverallChoice: 'A',
        canonicalDimensionScores: { visual_aesthetics: -2 },
      }),
    ];

    const agreement = computeInterAnnotatorAgreement(records, ['visual_aesthetics']);
    expect(agreement.overlappedPairCount).toBe(2);
    expect(agreement.rawAgreement).toBe(100);
    expect(agreement.fleissKappa).toBe(1);
    expect(agreement.krippendorffAlphaNominal).toBe(1);
    expect(agreement.dimensionAgreement[0]?.krippendorffAlphaOrdinal).toBeGreaterThan(0.8);

    const swap = computeSwapConsistency(records);
    expect(swap.checkedPairCount).toBe(1);
    expect(swap.consistentCount).toBe(1);
    expect(swap.consistencyRate).toBe(100);

    const bias = computePositionBias(records);
    expect(bias.overall.leftCount).toBe(2);
    expect(bias.overall.rightCount).toBe(3);
    expect(bias.overall.leftBiasPct).toBe(-20);
  });

  it('computes annotator quality scorecard, leave-one-out peer consensus, contested pairs, duration percentiles, and match health', () => {
    const records: ComparisonRecord[] = [];
    // 6 pairs rated by 3 annotators: Maya & Noah always agree on A, Rogue disagrees on 5/6 & clicks fast + fails a swap check
    for (let i = 1; i <= 6; i++) {
      records.push(
        makeRecord({
          matchId: 'm1',
          matchName: 'Calibration Wave 1',
          matchPairId: `p${i}`,
          promptTitle: `Deck Prompt ${i}`,
          ticketId: 't-maya',
          annotatorId: 'a-maya',
          annotatorName: 'Maya',
          rawOverallChoice: i % 2 === 0 ? 'left' : 'right',
          canonicalOverallChoice: 'A',
          timeSpentMs: 140_000,
          noteLength: 85,
        }),
        makeRecord({
          matchId: 'm1',
          matchName: 'Calibration Wave 1',
          matchPairId: `p${i}`,
          promptTitle: `Deck Prompt ${i}`,
          ticketId: 't-noah',
          annotatorId: 'a-noah',
          annotatorName: 'Noah',
          rawOverallChoice: i % 2 === 0 ? 'right' : 'left',
          canonicalOverallChoice: 'A',
          timeSpentMs: 210_000,
          noteLength: 60,
        }),
        makeRecord({
          matchId: 'm1',
          matchName: 'Calibration Wave 1',
          matchPairId: `p${i}`,
          promptTitle: `Deck Prompt ${i}`,
          ticketId: 't-rogue',
          annotatorId: 'a-rogue',
          annotatorName: 'Rogue',
          rawOverallChoice: 'left',
          canonicalOverallChoice: i === 1 ? 'A' : 'B',
          timeSpentMs: 12_000,
          noteLength: 4,
        }),
      );
    }
    // Rogue fails a hidden swap check on p1
    records.push(
      makeRecord({
        matchId: 'm1',
        matchName: 'Calibration Wave 1',
        matchPairId: 'p1',
        promptTitle: 'Deck Prompt 1',
        ticketId: 't-rogue',
        ticketItemId: 'item-swap',
        annotatorId: 'a-rogue',
        annotatorName: 'Rogue',
        isConsistencyCheck: true,
        displayOrder: 'BA',
        rawOverallChoice: 'left',
        canonicalOverallChoice: 'B',
        timeSpentMs: 10_000,
        noteLength: 2,
      }),
    );

    const quality = computeAnnotatorQuality(records);
    // Rogue should be sorted first (most flags: swap_fail, low_consensus, fast_clicker)
    expect(quality[0]!.annotatorName).toBe('Rogue');
    expect(quality[0]!.flags).toContain('swap_fail');
    expect(quality[0]!.flags).toContain('low_consensus');
    expect(quality[0]!.flags).toContain('fast_clicker');
    expect(quality[0]!.consensusAgreed).toBe(1);
    expect(quality[0]!.consensusTotal).toBe(6);

    const maya = quality.find((q) => q.annotatorName === 'Maya')!;
    expect(maya.flags).toEqual([]);
    expect(maya.medianNoteChars).toBe(85);

    const contested = computeContestedPairs(records);
    // Pairs p2..p6 are split 2A / 1B (66.7% consensus), p1 is unanimous 3A (excluded)
    expect(contested.length).toBe(5);
    expect(contested[0]!.consensusPct).toBe(66.7);
    expect(contested[0]!.votesA).toBe(2);
    expect(contested[0]!.votesB).toBe(1);

    const choice = computeChoiceBreakdown(records);
    expect(choice.total).toBe(19);
    expect(choice.decisivePct).toBe(100);

    const dur = computeDurationStats(records);
    expect(dur.fastCount).toBe(7); // Rogue's 7 fast answers (<20s)
    expect(dur.bins.find((b) => b.label === '<20s')?.count).toBe(7);
    expect(dur.bins.find((b) => b.label === '2-4m')?.count).toBe(12); // Maya 140s + Noah 210s

    const matchesSummary = computeMatchHealthSummaries(
      [{ id: 'm1', name: 'Calibration Wave 1', status: 'active' }],
      [
        { matchId: 'm1', status: 'submitted' },
        { matchId: 'm1', status: 'approved' },
        { matchId: 'm1', status: 'in_progress' },
        { matchId: 'm1', status: 'aborted' },
      ],
      records,
    );
    expect(matchesSummary[0]!.activeTickets).toBe(3);
    expect(matchesSummary[0]!.completedTickets).toBe(2);
    expect(matchesSummary[0]!.completionPct).toBe(66.7);
    expect(matchesSummary[0]!.swapConsistencyRate).toBe(0);
  });

  it('scores cross-ticket swap consistency checks by annotator + pair without cross-matching different annotators', () => {
    const records: ComparisonRecord[] = [
      // Maya rates p1 in ticket t1 (AB -> A) and swapped check in ticket t5 (BA -> A: consistent)
      makeRecord({
        matchId: 'm-cross',
        matchName: 'Cross-Ticket Wave',
        matchPairId: 'p1',
        ticketId: 't1',
        ticketItemId: 'item-1',
        annotatorId: 'a-maya',
        annotatorName: 'Maya',
        displayOrder: 'AB',
        isConsistencyCheck: false,
        rawOverallChoice: 'left',
        canonicalOverallChoice: 'A',
      }),
      makeRecord({
        matchId: 'm-cross',
        matchName: 'Cross-Ticket Wave',
        matchPairId: 'p1',
        ticketId: 't5',
        ticketItemId: 'item-2',
        annotatorId: 'a-maya',
        annotatorName: 'Maya',
        displayOrder: 'BA',
        isConsistencyCheck: true,
        rawOverallChoice: 'right',
        canonicalOverallChoice: 'A',
      }),
      // Noah rates p2 in ticket t2 (AB -> A) and swapped check in ticket t6 (BA -> B: inconsistent -> swap_fail)
      makeRecord({
        matchId: 'm-cross',
        matchName: 'Cross-Ticket Wave',
        matchPairId: 'p2',
        ticketId: 't2',
        ticketItemId: 'item-3',
        annotatorId: 'a-noah',
        annotatorName: 'Noah',
        displayOrder: 'AB',
        isConsistencyCheck: false,
        rawOverallChoice: 'left',
        canonicalOverallChoice: 'A',
      }),
      makeRecord({
        matchId: 'm-cross',
        matchName: 'Cross-Ticket Wave',
        matchPairId: 'p2',
        ticketId: 't6',
        ticketItemId: 'item-4',
        annotatorId: 'a-noah',
        annotatorName: 'Noah',
        displayOrder: 'BA',
        isConsistencyCheck: true,
        rawOverallChoice: 'left',
        canonicalOverallChoice: 'B',
      }),
      // Unpaired check for Maya on p2 (she has no base rating for p2; must NOT match Noah's base!)
      makeRecord({
        matchId: 'm-cross',
        matchName: 'Cross-Ticket Wave',
        matchPairId: 'p2',
        ticketId: 't5',
        ticketItemId: 'item-5',
        annotatorId: 'a-maya',
        annotatorName: 'Maya',
        displayOrder: 'BA',
        isConsistencyCheck: true,
        rawOverallChoice: 'right',
        canonicalOverallChoice: 'A',
      }),
    ];

    const swap = computeSwapConsistency(records);
    expect(swap.checkedPairCount).toBe(2);
    expect(swap.consistentCount).toBe(1);
    expect(swap.consistencyRate).toBe(50);

    const mayaSwap = swap.byAnnotator.find((a) => a.annotatorName === 'Maya')!;
    const noahSwap = swap.byAnnotator.find((a) => a.annotatorName === 'Noah')!;
    expect(mayaSwap).toMatchObject({ checkedCount: 1, consistentCount: 1, consistencyRate: 100 });
    expect(noahSwap).toMatchObject({ checkedCount: 1, consistentCount: 0, consistencyRate: 0 });

    const quality = computeAnnotatorQuality(records);
    const mayaQ = quality.find((q) => q.annotatorName === 'Maya')!;
    const noahQ = quality.find((q) => q.annotatorName === 'Noah')!;
    expect(mayaQ.flags).not.toContain('swap_fail');
    expect(noahQ.flags).toContain('swap_fail');

    const matchesSummary = computeMatchHealthSummaries(
      [{ id: 'm-cross', name: 'Cross-Ticket Wave', status: 'active' }],
      [
        { matchId: 'm-cross', status: 'approved' },
        { matchId: 'm-cross', status: 'approved' },
        { matchId: 'm-cross', status: 'dropped' },
      ],
      records,
    );
    expect(matchesSummary[0]!.swapChecked).toBe(2);
    expect(matchesSummary[0]!.swapConsistent).toBe(1);
    expect(matchesSummary[0]!.swapConsistencyRate).toBe(50);
    expect(matchesSummary[0]!.dropped).toBe(1);
    expect(matchesSummary[0]!.activeTickets).toBe(2);
    expect(matchesSummary[0]!.completionPct).toBe(100);
  });

  it('summarizes and sorts pair inspection annotations matching contested-pair tally rules', () => {
    const rows = [
      {
        id: 'r-tie',
        annotatorId: 'a3',
        annotatorName: 'Cara',
        isConsistencyCheck: false,
        canonicalOverallChoice: 'tie' as const,
      },
      {
        id: 'r-b-check',
        annotatorId: 'a2',
        annotatorName: 'Ben',
        isConsistencyCheck: true,
        canonicalOverallChoice: 'A' as const,
      },
      {
        id: 'r-b',
        annotatorId: 'a2',
        annotatorName: 'Ben',
        isConsistencyCheck: false,
        canonicalOverallChoice: 'B' as const,
      },
      {
        id: 'r-a',
        annotatorId: 'a1',
        annotatorName: 'Alice',
        isConsistencyCheck: false,
        canonicalOverallChoice: 'A' as const,
      },
    ];

    // Base tally excludes Ben's swap consistency check -> 1 A, 1 B, 1 Tie -> 33.3% consensus
    expect(summarizePairAnnotations(rows)).toEqual({
      raterCount: 3,
      votesA: 1,
      votesB: 1,
      votesTie: 1,
      votesBothBad: 0,
      consensusPct: 33.3,
    });
    expect(summarizePairAnnotations([])).toEqual({
      raterCount: 0,
      votesA: 0,
      votesB: 0,
      votesTie: 0,
      votesBothBad: 0,
      consensusPct: null,
    });

    // Sorted by choice (A -> B -> tie -> both_bad), primary votes before swap checks
    const sorted = sortPairAnnotations(rows);
    expect(sorted.map((r) => r.id)).toEqual(['r-a', 'r-b-check', 'r-b', 'r-tie']);
  });
});

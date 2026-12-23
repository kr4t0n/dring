import { describe, expect, it } from 'vitest';
import {
  computeCohensKappa,
  computeDimensionProfiles,
  computeFleissKappa,
  computeInterAnnotatorAgreement,
  computeKrippendorffAlpha,
  computeModelLeaderboard,
  computePositionBias,
  computeSwapConsistency,
  computeWinRateMatrix,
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
});

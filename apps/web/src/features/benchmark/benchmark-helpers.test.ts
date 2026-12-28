import { describe, expect, it } from 'vitest';
import { computePairwiseSummaries, computeParallelDomain } from './benchmark-helpers';

describe('computeParallelDomain', () => {
  it('returns [0, 100] when there are no finite values', () => {
    expect(computeParallelDomain([])).toEqual([0, 100]);
    expect(computeParallelDomain([null, undefined, Number.NaN])).toEqual([0, 100]);
  });

  it('pads tightly clustered win rates cleanly around parity', () => {
    expect(
      computeParallelDomain([50.9, 52.8, 57.7, 52.2, 54.0, 49.1, 43.0, 46.3, 44.8, 48.1, 49.4, 51.6]),
    ).toEqual([30, 70]);
  });

  it('expands to [0, 100] for wide-spread profiles', () => {
    expect(computeParallelDomain([0, 25, 75, 100])).toEqual([0, 100]);
    expect(computeParallelDomain([4, 96])).toEqual([0, 100]);
  });

  it('guarantees at least a 20-point span clamped to [0, 100] for flat or boundary scores', () => {
    const cases: number[][] = [
      [50, 50],
      [45, 45],
      [0, 0],
      [0, 1],
      [99, 100],
      [100, 100],
      [5, 5],
      [95, 95],
    ];
    for (const values of cases) {
      const [floor, ceil] = computeParallelDomain(values);
      expect(floor).toBeGreaterThanOrEqual(0);
      expect(ceil).toBeLessThanOrEqual(100);
      expect(ceil - floor).toBeGreaterThanOrEqual(20);
      for (const v of values) {
        expect(v).toBeGreaterThanOrEqual(floor);
        expect(v).toBeLessThanOrEqual(ceil);
      }
    }
  });
});

describe('computePairwiseSummaries', () => {
  const zero = { wins: 0, losses: 0, ties: 0, total: 0 };

  it('computes head-to-head records and breaks ties by larger sample size', () => {
    const summaries = computePairwiseSummaries({
      models: ['alpha', 'beta', 'gamma', 'delta'],
      matrix: [
        [null, 67, 67, 33],
        [33, null, 50, null],
        [33, 50, null, null],
        [67, null, null, null],
      ],
      counts: [
        [zero, { wins: 2, losses: 1, ties: 0, total: 3 }, { wins: 120, losses: 58, ties: 4, total: 182 }, { wins: 1, losses: 2, ties: 0, total: 3 }],
        [{ wins: 1, losses: 2, ties: 0, total: 3 }, zero, { wins: 1, losses: 1, ties: 0, total: 2 }, zero],
        [{ wins: 58, losses: 120, ties: 4, total: 182 }, { wins: 1, losses: 1, ties: 0, total: 2 }, zero, zero],
        [{ wins: 2, losses: 1, ties: 0, total: 3 }, zero, zero, zero],
      ],
    });

    // alpha: leads 2 (beta, gamma), trails 1 (delta); best tie-breaks 67% -> gamma (182 > 3)
    expect(summaries[0]).toMatchObject({
      modelName: 'alpha',
      faced: 3,
      totalOpponents: 3,
      leads: 2,
      trails: 1,
      splits: 0,
      best: { opponent: 'gamma', winRate: 67, total: 182 },
      toughest: { opponent: 'delta', winRate: 33, total: 3 },
    });

    // beta: trails 1 (alpha), splits 1 (gamma)
    expect(summaries[1]).toMatchObject({
      modelName: 'beta',
      faced: 2,
      leads: 0,
      trails: 1,
      splits: 1,
      best: { opponent: 'gamma', winRate: 50 },
      toughest: { opponent: 'alpha', winRate: 33 },
    });

    // delta: faced 1 winning matchup -> populates best only, toughest stays null
    expect(summaries[3]).toMatchObject({
      modelName: 'delta',
      faced: 1,
      leads: 1,
      trails: 0,
      splits: 0,
      best: { opponent: 'alpha', winRate: 67 },
      toughest: null,
    });
  });

  it('places a single losing matchup in toughest and handles unfaced models cleanly', () => {
    const summaries = computePairwiseSummaries({
      models: ['solo-loser', 'opponent', 'unfaced'],
      matrix: [
        [null, 0, null],
        [100, null, null],
        [null, null, null],
      ],
      counts: [
        [zero, { wins: 0, losses: 2, ties: 0, total: 2 }, zero],
        [{ wins: 2, losses: 0, ties: 0, total: 2 }, zero, zero],
        [zero, zero, zero],
      ],
    });

    expect(summaries[0]).toMatchObject({
      faced: 1,
      leads: 0,
      trails: 1,
      splits: 0,
      best: null,
      toughest: { opponent: 'opponent', winRate: 0 },
    });
    expect(summaries[2]).toMatchObject({
      faced: 0,
      leads: 0,
      trails: 0,
      splits: 0,
      best: null,
      toughest: null,
    });
  });
});

import { describe, expect, it } from 'vitest';
import { computeParallelDomain } from './benchmark-helpers';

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

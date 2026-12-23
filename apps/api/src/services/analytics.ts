import type {
  CanonicalOverallChoice,
  DimensionScores,
  DisplayOrder,
  RawOverallChoice,
} from '@dring/shared';
import { createRng } from './ticket-splitter.js';

export interface ComparisonRecord {
  matchId: string;
  matchName: string;
  matchPairId: string;
  ticketId: string;
  ticketItemId: string;
  annotatorId: string;
  annotatorName: string;
  domain: string;
  modelAId: string;
  modelAName: string;
  trialA: number;
  modelBId: string;
  modelBName: string;
  trialB: number;
  displayOrder: DisplayOrder;
  isConsistencyCheck: boolean;
  rawOverallChoice: RawOverallChoice;
  canonicalOverallChoice: CanonicalOverallChoice;
  canonicalDimensionScores: DimensionScores;
  timeSpentMs: number;
}

export interface ModelRatingRow {
  modelId: string;
  modelName: string;
  elo: number;
  ciLow: number;
  ciHigh: number;
  wins: number;
  losses: number;
  ties: number;
  bothBad: number;
  totalComparisons: number;
  winRate: number;
}

export interface WinRateMatrixResult {
  models: string[];
  /** Percentage 0..100 for row beating column; null on diagonal or no matches */
  matrix: Array<Array<number | null>>;
  counts: Array<Array<{ wins: number; losses: number; ties: number; total: number }>>;
}

export interface DimensionProfileRow {
  modelName: string;
  scores: Record<string, number | null>;
}

export interface DomainRankingRow {
  domain: string;
  rankings: Array<{ modelName: string; winRate: number; comparisons: number }>;
}

export interface AnnotatorPairAgreement {
  annotatorAId: string;
  annotatorAName: string;
  annotatorBId: string;
  annotatorBName: string;
  sharedPairs: number;
  rawAgreement: number;
  cohensKappa: number | null;
}

export interface AgreementSummary {
  overlappedPairCount: number;
  totalCoRatedPairs: number;
  rawAgreement: number | null;
  fleissKappa: number | null;
  krippendorffAlphaNominal: number | null;
  meanCohensKappa: number | null;
  annotatorPairs: AnnotatorPairAgreement[];
  annotatorMatrix: {
    annotators: string[];
    matrix: Array<Array<number | null>>;
  };
  dimensionAgreement: Array<{
    dimension: string;
    overlappedPairs: number;
    rawAgreement: number | null;
    krippendorffAlphaOrdinal: number | null;
  }>;
}

export interface SwapConsistencySummary {
  checkedPairCount: number;
  consistentCount: number;
  consistencyRate: number | null;
  byAnnotator: Array<{
    annotatorId: string;
    annotatorName: string;
    checkedCount: number;
    consistentCount: number;
    consistencyRate: number | null;
  }>;
}

export interface PositionBiasRow {
  label: string;
  id: string;
  leftCount: number;
  rightCount: number;
  tieCount: number;
  bothBadCount: number;
  total: number;
  /** (left - right) / (left + right) * 100, in [-100, +100] */
  leftBiasPct: number;
}

export interface PositionBiasSummary {
  overall: PositionBiasRow;
  byAnnotator: PositionBiasRow[];
  byMatch: PositionBiasRow[];
}

function round(value: number, decimals = 3): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * Fits regularized Bradley-Terry strengths via Hunter's MM algorithm and converts
 * log-strengths to Elo centered at 1000.
 */
export function fitBradleyTerryElo(
  modelIds: readonly string[],
  comparisons: readonly Pick<
    ComparisonRecord,
    'modelAId' | 'modelBId' | 'canonicalOverallChoice'
  >[],
): Map<string, number> {
  const n = modelIds.length;
  const result = new Map<string, number>();
  if (n === 0) return result;
  if (n === 1) {
    result.set(modelIds[0]!, 1000);
    return result;
  }

  const idxOf = new Map<string, number>(modelIds.map((id, idx) => [id, idx]));
  const wins = new Float64Array(n);
  const pairTotals: Float64Array[] = Array.from({ length: n }, () => new Float64Array(n));

  for (const c of comparisons) {
    if (c.modelAId === c.modelBId) continue;
    if (c.canonicalOverallChoice === 'both_bad') continue;
    const i = idxOf.get(c.modelAId);
    const j = idxOf.get(c.modelBId);
    if (i === undefined || j === undefined) continue;

    pairTotals[i]![j]! += 1;
    pairTotals[j]![i]! += 1;

    if (c.canonicalOverallChoice === 'A') {
      wins[i]! += 1;
    } else if (c.canonicalOverallChoice === 'B') {
      wins[j]! += 1;
    } else if (c.canonicalOverallChoice === 'tie') {
      wins[i]! += 0.5;
      wins[j]! += 0.5;
    }
  }

  // Tiny symmetric prior keeps disconnected or undefeated models finite
  const prior = 0.05;
  const p = new Float64Array(n).fill(1);

  for (let iter = 0; iter < 150; iter++) {
    let maxDiff = 0;
    const next = new Float64Array(n);

    for (let i = 0; i < n; i++) {
      let denom = 0;
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const nij = pairTotals[i]![j]! + 2 * prior;
        denom += nij / (p[i]! + p[j]!);
      }
      const numer = wins[i]! + (n - 1) * prior;
      next[i] = denom > 0 ? numer / denom : 1;
    }

    // Normalize geometric mean to 1
    let logSum = 0;
    for (let i = 0; i < n; i++) {
      logSum += Math.log(Math.max(1e-12, next[i]!));
    }
    const geoMean = Math.exp(logSum / n);
    for (let i = 0; i < n; i++) {
      next[i] = next[i]! / geoMean;
      maxDiff = Math.max(maxDiff, Math.abs(next[i]! - p[i]!));
      p[i] = next[i]!;
    }
    if (maxDiff < 1e-8) break;
  }

  const eloScale = 400 / Math.LN10;
  for (let i = 0; i < n; i++) {
    const elo = 1000 + eloScale * Math.log(Math.max(1e-12, p[i]!));
    result.set(modelIds[i]!, Math.round(elo));
  }
  return result;
}

export function computeModelLeaderboard(
  comparisons: readonly ComparisonRecord[],
  options?: { bootstrapSamples?: number; seed?: number },
): ModelRatingRow[] {
  // Exclude consistency-check duplicates & same-model trial pairs from cross-model leaderboard
  const crossModel = comparisons.filter(
    (c) => !c.isConsistencyCheck && c.modelAId !== c.modelBId,
  );

  const modelNameById = new Map<string, string>();
  const stats = new Map<
    string,
    { wins: number; losses: number; ties: number; bothBad: number; total: number }
  >();

  const ensureModel = (id: string, name: string) => {
    modelNameById.set(id, name);
    if (!stats.has(id)) {
      stats.set(id, { wins: 0, losses: 0, ties: 0, bothBad: 0, total: 0 });
    }
    return stats.get(id)!;
  };

  for (const c of crossModel) {
    const sA = ensureModel(c.modelAId, c.modelAName);
    const sB = ensureModel(c.modelBId, c.modelBName);
    sA.total += 1;
    sB.total += 1;

    if (c.canonicalOverallChoice === 'A') {
      sA.wins += 1;
      sB.losses += 1;
    } else if (c.canonicalOverallChoice === 'B') {
      sB.wins += 1;
      sA.losses += 1;
    } else if (c.canonicalOverallChoice === 'tie') {
      sA.ties += 1;
      sB.ties += 1;
    } else {
      sA.bothBad += 1;
      sB.bothBad += 1;
    }
  }

  const modelIds = [...stats.keys()].sort((a, b) =>
    (modelNameById.get(a) ?? a).localeCompare(modelNameById.get(b) ?? b),
  );
  if (modelIds.length === 0) return [];

  const pointElo = fitBradleyTerryElo(modelIds, crossModel);

  const bootstrapCount = options?.bootstrapSamples ?? 150;
  const rng = createRng(options?.seed ?? 2026);
  const samplesByModel = new Map<string, number[]>(modelIds.map((id) => [id, []]));

  if (crossModel.length > 0 && bootstrapCount > 0) {
    for (let b = 0; b < bootstrapCount; b++) {
      const resample: ComparisonRecord[] = [];
      for (let k = 0; k < crossModel.length; k++) {
        resample.push(crossModel[Math.floor(rng() * crossModel.length)]!);
      }
      const bElo = fitBradleyTerryElo(modelIds, resample);
      for (const id of modelIds) {
        samplesByModel.get(id)!.push(bElo.get(id) ?? 1000);
      }
    }
  }

  const rows: ModelRatingRow[] = modelIds.map((id) => {
    const s = stats.get(id)!;
    const elo = pointElo.get(id) ?? 1000;
    const boot = (samplesByModel.get(id) ?? [elo]).sort((a, b) => a - b);
    const lowIdx = Math.floor(boot.length * 0.025);
    const highIdx = Math.min(boot.length - 1, Math.floor(boot.length * 0.975));
    const nonBothBad = s.wins + s.losses + s.ties;
    const winRate = nonBothBad > 0 ? round(((s.wins + 0.5 * s.ties) / nonBothBad) * 100, 1) : 0;

    return {
      modelId: id,
      modelName: modelNameById.get(id) ?? id,
      elo,
      ciLow: boot[lowIdx] ?? elo,
      ciHigh: boot[highIdx] ?? elo,
      wins: s.wins,
      losses: s.losses,
      ties: s.ties,
      bothBad: s.bothBad,
      totalComparisons: s.total,
      winRate,
    };
  });

  return rows.sort((a, b) => b.elo - a.elo || b.winRate - a.winRate);
}

export function computeWinRateMatrix(
  comparisons: readonly ComparisonRecord[],
  orderedModelNames?: readonly string[],
): WinRateMatrixResult {
  const crossModel = comparisons.filter(
    (c) => !c.isConsistencyCheck && c.modelAId !== c.modelBId && c.canonicalOverallChoice !== 'both_bad',
  );

  const modelNames = orderedModelNames
    ? [...orderedModelNames]
    : [...new Set(crossModel.flatMap((c) => [c.modelAName, c.modelBName]))].sort();

  const idxOf = new Map(modelNames.map((m, i) => [m, i]));
  const counts = modelNames.map(() =>
    modelNames.map(() => ({ wins: 0, losses: 0, ties: 0, total: 0 })),
  );

  for (const c of crossModel) {
    const i = idxOf.get(c.modelAName);
    const j = idxOf.get(c.modelBName);
    if (i === undefined || j === undefined || i === j) continue;

    counts[i]![j]!.total += 1;
    counts[j]![i]!.total += 1;

    if (c.canonicalOverallChoice === 'A') {
      counts[i]![j]!.wins += 1;
      counts[j]![i]!.losses += 1;
    } else if (c.canonicalOverallChoice === 'B') {
      counts[j]![i]!.wins += 1;
      counts[i]![j]!.losses += 1;
    } else {
      counts[i]![j]!.ties += 1;
      counts[j]![i]!.ties += 1;
    }
  }

  const matrix = counts.map((row, i) =>
    row.map((cell, j) => {
      if (i === j || cell.total === 0) return null;
      return round(((cell.wins + 0.5 * cell.ties) / cell.total) * 100, 1);
    }),
  );

  return { models: modelNames, matrix, counts };
}

export function computeDimensionProfiles(
  comparisons: readonly ComparisonRecord[],
  dimensions: readonly string[],
  orderedModelNames?: readonly string[],
): DimensionProfileRow[] {
  const crossModel = comparisons.filter(
    (c) => !c.isConsistencyCheck && c.modelAId !== c.modelBId,
  );
  const modelNames = orderedModelNames
    ? [...orderedModelNames]
    : [...new Set(crossModel.flatMap((c) => [c.modelAName, c.modelBName]))].sort();

  return modelNames.map((modelName) => {
    const scores: Record<string, number | null> = {};
    for (const dim of dimensions) {
      let points = 0;
      let total = 0;
      for (const c of crossModel) {
        const val = c.canonicalDimensionScores[dim];
        if (val === undefined) continue;
        if (c.modelAName === modelName) {
          // Canonical: negative favors A, positive favors B
          total += 1;
          points += val < 0 ? 1 : val === 0 ? 0.5 : 0;
        } else if (c.modelBName === modelName) {
          total += 1;
          points += val > 0 ? 1 : val === 0 ? 0.5 : 0;
        }
      }
      scores[dim] = total > 0 ? round((points / total) * 100, 1) : null;
    }
    return { modelName, scores };
  });
}

export function computeDomainRankings(comparisons: readonly ComparisonRecord[]): DomainRankingRow[] {
  const crossModel = comparisons.filter(
    (c) => !c.isConsistencyCheck && c.modelAId !== c.modelBId && c.canonicalOverallChoice !== 'both_bad',
  );
  const domains = [...new Set(crossModel.map((c) => c.domain))].sort();

  return domains.map((domain) => {
    const subset = crossModel.filter((c) => c.domain === domain);
    const byModel = new Map<string, { points: number; total: number }>();

    for (const c of subset) {
      const a = byModel.get(c.modelAName) ?? { points: 0, total: 0 };
      const b = byModel.get(c.modelBName) ?? { points: 0, total: 0 };
      a.total += 1;
      b.total += 1;
      if (c.canonicalOverallChoice === 'A') a.points += 1;
      else if (c.canonicalOverallChoice === 'B') b.points += 1;
      else {
        a.points += 0.5;
        b.points += 0.5;
      }
      byModel.set(c.modelAName, a);
      byModel.set(c.modelBName, b);
    }

    const rankings = [...byModel.entries()]
      .map(([modelName, s]) => ({
        modelName,
        winRate: round((s.points / s.total) * 100, 1),
        comparisons: s.total,
      }))
      .sort((x, y) => y.winRate - x.winRate || x.modelName.localeCompare(y.modelName));

    return { domain, rankings };
  });
}

export function computeCohensKappa(
  pairs: ReadonlyArray<readonly [string, string]>,
): number | null {
  const n = pairs.length;
  if (n === 0) return null;

  const categories = [...new Set(pairs.flatMap(([a, b]) => [a, b]))];
  let agree = 0;
  const countA = new Map<string, number>();
  const countB = new Map<string, number>();

  for (const [a, b] of pairs) {
    if (a === b) agree += 1;
    countA.set(a, (countA.get(a) ?? 0) + 1);
    countB.set(b, (countB.get(b) ?? 0) + 1);
  }

  const po = agree / n;
  let pe = 0;
  for (const cat of categories) {
    pe += ((countA.get(cat) ?? 0) / n) * ((countB.get(cat) ?? 0) / n);
  }

  if (Math.abs(1 - pe) < 1e-12) {
    return po === 1 ? 1 : 0;
  }
  return round((po - pe) / (1 - pe), 3);
}

/**
 * Generalized Fleiss' Kappa over items rated by >= 2 raters.
 */
export function computeFleissKappa(items: readonly (readonly string[])[]): number | null {
  const multi = items.filter((ratings) => ratings.length >= 2);
  if (multi.length === 0) return null;

  const categories = [...new Set(multi.flat())];
  let totalRatings = 0;
  const catTotals = new Map<string, number>();

  let sumPi = 0;
  for (const ratings of multi) {
    const ni = ratings.length;
    totalRatings += ni;
    const itemCounts = new Map<string, number>();
    for (const r of ratings) {
      itemCounts.set(r, (itemCounts.get(r) ?? 0) + 1);
      catTotals.set(r, (catTotals.get(r) ?? 0) + 1);
    }
    let agreePairs = 0;
    for (const count of itemCounts.values()) {
      agreePairs += count * (count - 1);
    }
    sumPi += agreePairs / (ni * (ni - 1));
  }

  const pBar = sumPi / multi.length;
  let pe = 0;
  for (const cat of categories) {
    const pj = (catTotals.get(cat) ?? 0) / totalRatings;
    pe += pj * pj;
  }

  if (Math.abs(1 - pe) < 1e-12) {
    return pBar === 1 ? 1 : 0;
  }
  return round((pBar - pe) / (1 - pe), 3);
}

/**
 * Exact Krippendorff's Alpha supporting nominal or interval/ordinal distance metrics.
 */
export function computeKrippendorffAlpha<T extends string | number>(
  items: readonly (readonly T[])[],
  distanceSquared: (a: T, b: T) => number,
): number | null {
  const multi = items.filter((ratings) => ratings.length >= 2);
  if (multi.length === 0) return null;

  const allValues: T[] = [];
  let observedNumerator = 0;

  for (const ratings of multi) {
    const m = ratings.length;
    for (const v of ratings) allValues.push(v);

    let itemDisagreement = 0;
    for (let i = 0; i < m; i++) {
      for (let j = i + 1; j < m; j++) {
        itemDisagreement += distanceSquared(ratings[i]!, ratings[j]!);
      }
    }
    // Each unordered pair counted once, multiply by 2 for symmetric coincidence matrix
    observedNumerator += (2 * itemDisagreement) / (m - 1);
  }

  const N = allValues.length;
  if (N < 2) return null;

  const Do = observedNumerator / N;

  // Expected disagreement over all N*(N-1) ordered pairs of ratings
  const freq = new Map<T, number>();
  for (const v of allValues) {
    freq.set(v, (freq.get(v) ?? 0) + 1);
  }
  const uniqueVals = [...freq.keys()];
  let expectedSum = 0;
  for (let i = 0; i < uniqueVals.length; i++) {
    for (let j = 0; j < uniqueVals.length; j++) {
      if (i === j) continue;
      const vi = uniqueVals[i]!;
      const vj = uniqueVals[j]!;
      expectedSum += freq.get(vi)! * freq.get(vj)! * distanceSquared(vi, vj);
    }
  }
  const De = expectedSum / (N * (N - 1));

  if (De < 1e-12) {
    return Do < 1e-12 ? 1 : 0;
  }
  return round(1 - Do / De, 3);
}

export function computeInterAnnotatorAgreement(
  comparisons: readonly ComparisonRecord[],
  dimensions: readonly string[],
): AgreementSummary {
  // Only base (non-consistency-check) items participate in cross-annotator overlap
  const base = comparisons.filter((c) => !c.isConsistencyCheck);

  // Deduplicate per (matchPairId, annotatorId)
  const byPair = new Map<string, Map<string, ComparisonRecord>>();
  const annotatorNames = new Map<string, string>();

  for (const c of base) {
    annotatorNames.set(c.annotatorId, c.annotatorName);
    let pairMap = byPair.get(c.matchPairId);
    if (!pairMap) {
      pairMap = new Map();
      byPair.set(c.matchPairId, pairMap);
    }
    pairMap.set(c.annotatorId, c);
  }

  const overlappedItems: ComparisonRecord[][] = [];
  for (const map of byPair.values()) {
    if (map.size >= 2) {
      overlappedItems.push([...map.values()]);
    }
  }

  // Pairwise annotator co-ratings
  const pairBuckets = new Map<string, { aId: string; bId: string; pairs: Array<[string, string]> }>();
  let totalCoRated = 0;
  let totalAgreed = 0;

  for (const group of overlappedItems) {
    const sorted = [...group].sort((x, y) => x.annotatorId.localeCompare(y.annotatorId));
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        const a = sorted[i]!;
        const b = sorted[j]!;
        totalCoRated += 1;
        if (a.canonicalOverallChoice === b.canonicalOverallChoice) {
          totalAgreed += 1;
        }
        const key = `${a.annotatorId}::${b.annotatorId}`;
        const bucket = pairBuckets.get(key) ?? {
          aId: a.annotatorId,
          bId: b.annotatorId,
          pairs: [],
        };
        bucket.pairs.push([a.canonicalOverallChoice, b.canonicalOverallChoice]);
        pairBuckets.set(key, bucket);
      }
    }
  }

  const annotatorPairs: AnnotatorPairAgreement[] = [...pairBuckets.values()].map((b) => {
    const agreed = b.pairs.filter(([x, y]) => x === y).length;
    return {
      annotatorAId: b.aId,
      annotatorAName: annotatorNames.get(b.aId) ?? b.aId,
      annotatorBId: b.bId,
      annotatorBName: annotatorNames.get(b.bId) ?? b.bId,
      sharedPairs: b.pairs.length,
      rawAgreement: round((agreed / b.pairs.length) * 100, 1),
      cohensKappa: computeCohensKappa(b.pairs),
    };
  });

  const validKappas = annotatorPairs
    .map((p) => p.cohensKappa)
    .filter((k): k is number => k !== null);
  const meanCohensKappa =
    validKappas.length > 0
      ? round(validKappas.reduce((s, k) => s + k, 0) / validKappas.length, 3)
      : null;

  const nominalItems = overlappedItems.map((group) =>
    group.map((r) => r.canonicalOverallChoice),
  );
  const fleissKappa = computeFleissKappa(nominalItems);
  const krippendorffAlphaNominal = computeKrippendorffAlpha<string>(
    nominalItems,
    (a, b) => (a === b ? 0 : 1),
  );

  // Annotator x Annotator agreement matrix (%)
  const annotatorIds = [...annotatorNames.keys()].sort((a, b) =>
    (annotatorNames.get(a) ?? a).localeCompare(annotatorNames.get(b) ?? b),
  );
  const annotatorLabels = annotatorIds.map((id) => annotatorNames.get(id) ?? id);
  const matrix: Array<Array<number | null>> = annotatorIds.map(() =>
    annotatorIds.map(() => null),
  );

  const annIdx = new Map(annotatorIds.map((id, i) => [id, i]));
  for (const p of annotatorPairs) {
    const i = annIdx.get(p.annotatorAId);
    const j = annIdx.get(p.annotatorBId);
    if (i !== undefined && j !== undefined) {
      matrix[i]![j] = p.rawAgreement;
      matrix[j]![i] = p.rawAgreement;
    }
  }

  // Per-dimension ordinal agreement (interval squared diff on [-2..+2])
  const dimensionAgreement = dimensions.map((dimension) => {
    const dimItems: number[][] = [];
    let coPairs = 0;
    let exactMatch = 0;

    for (const group of overlappedItems) {
      const vals = group
        .map((r) => r.canonicalDimensionScores[dimension])
        .filter((v): v is number => v !== undefined);
      if (vals.length >= 2) {
        dimItems.push(vals);
        for (let i = 0; i < vals.length; i++) {
          for (let j = i + 1; j < vals.length; j++) {
            coPairs += 1;
            if (vals[i] === vals[j]) exactMatch += 1;
          }
        }
      }
    }

    return {
      dimension,
      overlappedPairs: dimItems.length,
      rawAgreement: coPairs > 0 ? round((exactMatch / coPairs) * 100, 1) : null,
      krippendorffAlphaOrdinal: computeKrippendorffAlpha<number>(
        dimItems,
        (a, b) => (a - b) * (a - b),
      ),
    };
  });

  return {
    overlappedPairCount: overlappedItems.length,
    totalCoRatedPairs: totalCoRated,
    rawAgreement: totalCoRated > 0 ? round((totalAgreed / totalCoRated) * 100, 1) : null,
    fleissKappa,
    krippendorffAlphaNominal,
    meanCohensKappa,
    annotatorPairs,
    annotatorMatrix: {
      annotators: annotatorLabels,
      matrix,
    },
    dimensionAgreement,
  };
}

export function computeSwapConsistency(
  comparisons: readonly ComparisonRecord[],
): SwapConsistencySummary {
  const baseByTicketPair = new Map<string, ComparisonRecord>();
  const checks: ComparisonRecord[] = [];

  for (const c of comparisons) {
    if (c.isConsistencyCheck) {
      checks.push(c);
    } else {
      baseByTicketPair.set(`${c.ticketId}::${c.matchPairId}`, c);
    }
  }

  let checkedPairCount = 0;
  let consistentCount = 0;
  const byAnnotatorMap = new Map<
    string,
    { annotatorId: string; annotatorName: string; checked: number; consistent: number }
  >();

  for (const check of checks) {
    const base = baseByTicketPair.get(`${check.ticketId}::${check.matchPairId}`);
    if (!base) continue;

    checkedPairCount += 1;
    const isConsistent = base.canonicalOverallChoice === check.canonicalOverallChoice;
    if (isConsistent) consistentCount += 1;

    const entry = byAnnotatorMap.get(check.annotatorId) ?? {
      annotatorId: check.annotatorId,
      annotatorName: check.annotatorName,
      checked: 0,
      consistent: 0,
    };
    entry.checked += 1;
    if (isConsistent) entry.consistent += 1;
    byAnnotatorMap.set(check.annotatorId, entry);
  }

  return {
    checkedPairCount,
    consistentCount,
    consistencyRate:
      checkedPairCount > 0 ? round((consistentCount / checkedPairCount) * 100, 1) : null,
    byAnnotator: [...byAnnotatorMap.values()]
      .map((e) => ({
        annotatorId: e.annotatorId,
        annotatorName: e.annotatorName,
        checkedCount: e.checked,
        consistentCount: e.consistent,
        consistencyRate: e.checked > 0 ? round((e.consistent / e.checked) * 100, 1) : null,
      }))
      .sort((a, b) => a.annotatorName.localeCompare(b.annotatorName)),
  };
}

function summarizeBiasGroup(
  id: string,
  label: string,
  records: readonly ComparisonRecord[],
): PositionBiasRow {
  let leftCount = 0;
  let rightCount = 0;
  let tieCount = 0;
  let bothBadCount = 0;

  for (const r of records) {
    if (r.rawOverallChoice === 'left') leftCount += 1;
    else if (r.rawOverallChoice === 'right') rightCount += 1;
    else if (r.rawOverallChoice === 'tie') tieCount += 1;
    else bothBadCount += 1;
  }

  const decisive = leftCount + rightCount;
  const leftBiasPct =
    decisive > 0 ? round(((leftCount - rightCount) / decisive) * 100, 1) : 0;

  return {
    id,
    label,
    leftCount,
    rightCount,
    tieCount,
    bothBadCount,
    total: records.length,
    leftBiasPct,
  };
}

export function computePositionBias(comparisons: readonly ComparisonRecord[]): PositionBiasSummary {
  const overall = summarizeBiasGroup('overall', 'All Annotations', comparisons);

  const byAnn = new Map<string, { name: string; records: ComparisonRecord[] }>();
  const byMatch = new Map<string, { name: string; records: ComparisonRecord[] }>();

  for (const c of comparisons) {
    const ann = byAnn.get(c.annotatorId) ?? { name: c.annotatorName, records: [] };
    ann.records.push(c);
    byAnn.set(c.annotatorId, ann);

    const m = byMatch.get(c.matchId) ?? { name: c.matchName, records: [] };
    m.records.push(c);
    byMatch.set(c.matchId, m);
  }

  return {
    overall,
    byAnnotator: [...byAnn.entries()]
      .map(([id, g]) => summarizeBiasGroup(id, g.name, g.records))
      .sort((a, b) => Math.abs(b.leftBiasPct) - Math.abs(a.leftBiasPct)),
    byMatch: [...byMatch.entries()]
      .map(([id, g]) => summarizeBiasGroup(id, g.name, g.records))
      .sort((a, b) => Math.abs(b.leftBiasPct) - Math.abs(a.leftBiasPct)),
  };
}

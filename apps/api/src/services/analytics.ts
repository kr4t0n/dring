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
  promptTitle?: string;
  noteLength?: number;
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
  const baseByTicketAnnotatorPair = new Map<string, ComparisonRecord>();
  const baseByAnnotatorPair = new Map<string, ComparisonRecord>();
  const checks: ComparisonRecord[] = [];

  for (const c of comparisons) {
    if (c.isConsistencyCheck) {
      checks.push(c);
    } else {
      baseByTicketAnnotatorPair.set(`${c.ticketId}::${c.annotatorId}::${c.matchPairId}`, c);
      baseByAnnotatorPair.set(`${c.annotatorId}::${c.matchPairId}`, c);
    }
  }

  let checkedPairCount = 0;
  let consistentCount = 0;
  const byAnnotatorMap = new Map<
    string,
    { annotatorId: string; annotatorName: string; checked: number; consistent: number }
  >();

  for (const check of checks) {
    // Prefer same-ticket base item for within-ticket checks; fall back to same
    // annotator + canonical pair across tickets for cross-ticket swap checks.
    const base =
      baseByTicketAnnotatorPair.get(
        `${check.ticketId}::${check.annotatorId}::${check.matchPairId}`,
      ) ?? baseByAnnotatorPair.get(`${check.annotatorId}::${check.matchPairId}`);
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

export type AnnotatorQualityFlag =
  | 'swap_fail'
  | 'low_consensus'
  | 'fast_clicker'
  | 'position_bias'
  | 'high_tie';

export interface AnnotatorQualityRow {
  annotatorId: string;
  annotatorName: string;
  annotationsCount: number;
  ticketsCount: number;
  consensusAgreed: number;
  consensusTotal: number;
  consensusRate: number | null;
  swapChecked: number;
  swapConsistent: number;
  swapRate: number | null;
  leftBiasPct: number;
  decisiveCount: number;
  tieBothBadCount: number;
  tieBothBadPct: number;
  medianDurationSec: number;
  fastCount: number;
  medianNoteChars: number;
  flags: AnnotatorQualityFlag[];
}

export interface ContestedPairRow {
  matchPairId: string;
  matchId: string;
  matchName: string;
  domain: string;
  promptTitle: string;
  modelAName: string;
  modelBName: string;
  raterCount: number;
  votesA: number;
  votesB: number;
  votesTie: number;
  votesBothBad: number;
  consensusPct: number;
}

export interface PairAnnotationSummaryInput {
  annotatorId: string;
  annotatorName: string;
  isConsistencyCheck: boolean;
  canonicalOverallChoice: CanonicalOverallChoice;
}

export interface PairVoteSummary {
  raterCount: number;
  votesA: number;
  votesB: number;
  votesTie: number;
  votesBothBad: number;
  consensusPct: number | null;
}

export interface ChoiceBreakdown {
  total: number;
  decisive: number;
  decisivePct: number;
  tie: number;
  tiePct: number;
  bothBad: number;
  bothBadPct: number;
}

export interface DurationBinRow {
  label: string;
  minSec: number;
  maxSec: number | null;
  count: number;
}

export interface DurationStats {
  count: number;
  p25Sec: number;
  medianSec: number;
  p75Sec: number;
  p90Sec: number;
  fastCount: number;
  fastPct: number;
  bins: DurationBinRow[];
}

export interface MatchHealthRow {
  matchId: string;
  matchName: string;
  status: string;
  totalTickets: number;
  activeTickets: number;
  completedTickets: number;
  completionPct: number;
  inProgress: number;
  awaitingReview: number;
  approved: number;
  rejected: number;
  aborted: number;
  dropped: number;
  annotationsCount: number;
  overlappedPairs: number;
  rawAgreement: number | null;
  krippendorffAlpha: number | null;
  swapChecked: number;
  swapConsistent: number;
  swapConsistencyRate: number | null;
  leftBiasPct: number;
  medianDurationSec: number;
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[idx]!;
}

export function computeChoiceBreakdown(comparisons: readonly ComparisonRecord[]): ChoiceBreakdown {
  const total = comparisons.length;
  let decisive = 0;
  let tie = 0;
  let bothBad = 0;
  for (const c of comparisons) {
    if (c.canonicalOverallChoice === 'A' || c.canonicalOverallChoice === 'B') decisive += 1;
    else if (c.canonicalOverallChoice === 'tie') tie += 1;
    else bothBad += 1;
  }
  return {
    total,
    decisive,
    decisivePct: total > 0 ? round((decisive / total) * 100, 1) : 0,
    tie,
    tiePct: total > 0 ? round((tie / total) * 100, 1) : 0,
    bothBad,
    bothBadPct: total > 0 ? round((bothBad / total) * 100, 1) : 0,
  };
}

export function computeDurationStats(comparisons: readonly ComparisonRecord[]): DurationStats {
  const durationsSec = comparisons
    .map((r) => Math.round(r.timeSpentMs / 1000))
    .filter((s) => s > 0 && s < 3600)
    .sort((a, b) => a - b);

  const count = durationsSec.length;
  const fastCount = durationsSec.filter((s) => s < 20).length;

  const bucketDefs: ReadonlyArray<{ label: string; minSec: number; maxSec: number | null }> = [
    { label: '<20s', minSec: 0, maxSec: 20 },
    { label: '20-60s', minSec: 20, maxSec: 60 },
    { label: '1-2m', minSec: 60, maxSec: 120 },
    { label: '2-4m', minSec: 120, maxSec: 240 },
    { label: '4-8m', minSec: 240, maxSec: 480 },
    { label: '8m+', minSec: 480, maxSec: null },
  ];

  const bins: DurationBinRow[] = bucketDefs.map((b) => ({
    label: b.label,
    minSec: b.minSec,
    maxSec: b.maxSec,
    count: durationsSec.filter((s) => s >= b.minSec && (b.maxSec === null || s < b.maxSec)).length,
  }));

  return {
    count,
    p25Sec: percentile(durationsSec, 0.25),
    medianSec: percentile(durationsSec, 0.5),
    p75Sec: percentile(durationsSec, 0.75),
    p90Sec: percentile(durationsSec, 0.9),
    fastCount,
    fastPct: count > 0 ? round((fastCount / count) * 100, 1) : 0,
    bins,
  };
}

/**
 * Computes per-annotator quality scorecard including leave-one-out peer consensus,
 * hidden swap consistency, L/R position bias, pace, rationale length, and risk flags.
 */
export function computeAnnotatorQuality(
  comparisons: readonly ComparisonRecord[],
): AnnotatorQualityRow[] {
  const baseByPair = new Map<string, Map<string, ComparisonRecord>>();
  const byAnnotator = new Map<string, { name: string; records: ComparisonRecord[] }>();

  for (const c of comparisons) {
    const entry = byAnnotator.get(c.annotatorId) ?? { name: c.annotatorName, records: [] };
    entry.records.push(c);
    byAnnotator.set(c.annotatorId, entry);

    if (!c.isConsistencyCheck) {
      let pairMap = baseByPair.get(c.matchPairId);
      if (!pairMap) {
        pairMap = new Map();
        baseByPair.set(c.matchPairId, pairMap);
      }
      pairMap.set(c.annotatorId, c);
    }
  }

  // Leave-one-out peer consensus per annotator
  const consensusByAnn = new Map<string, { agreed: number; total: number }>();
  for (const pairMap of baseByPair.values()) {
    if (pairMap.size < 2) continue;
    const entries = [...pairMap.entries()];
    for (const [annId, rec] of entries) {
      const peerCounts = new Map<CanonicalOverallChoice, number>();
      for (const [otherId, otherRec] of entries) {
        if (otherId === annId) continue;
        peerCounts.set(
          otherRec.canonicalOverallChoice,
          (peerCounts.get(otherRec.canonicalOverallChoice) ?? 0) + 1,
        );
      }
      // Find strictly unique peer mode (skip ambiguous peer ties like 1A vs 1B)
      let topChoice: CanonicalOverallChoice | null = null;
      let topCount = 0;
      let tied = false;
      for (const [choice, cnt] of peerCounts.entries()) {
        if (cnt > topCount) {
          topChoice = choice;
          topCount = cnt;
          tied = false;
        } else if (cnt === topCount) {
          tied = true;
        }
      }
      if (!topChoice || tied) continue;
      const bucket = consensusByAnn.get(annId) ?? { agreed: 0, total: 0 };
      bucket.total += 1;
      if (rec.canonicalOverallChoice === topChoice) bucket.agreed += 1;
      consensusByAnn.set(annId, bucket);
    }
  }

  const swap = computeSwapConsistency(comparisons);
  const swapByAnn = new Map(swap.byAnnotator.map((s) => [s.annotatorId, s]));

  const rows: AnnotatorQualityRow[] = [];
  for (const [annotatorId, { name, records }] of byAnnotator.entries()) {
    const ticketsSet = new Set(records.map((r) => r.ticketId));
    let leftCount = 0;
    let rightCount = 0;
    let tieBothBadCount = 0;
    const durationsSec: number[] = [];
    const noteLengths: number[] = [];

    for (const r of records) {
      if (r.rawOverallChoice === 'left') leftCount += 1;
      else if (r.rawOverallChoice === 'right') rightCount += 1;
      else tieBothBadCount += 1;

      const sec = Math.round(r.timeSpentMs / 1000);
      if (sec > 0 && sec < 3600) durationsSec.push(sec);
      if (typeof r.noteLength === 'number') noteLengths.push(r.noteLength);
    }

    durationsSec.sort((a, b) => a - b);
    noteLengths.sort((a, b) => a - b);

    const annotationsCount = records.length;
    const decisiveCount = leftCount + rightCount;
    const leftBiasPct =
      decisiveCount > 0 ? round(((leftCount - rightCount) / decisiveCount) * 100, 1) : 0;
    const tieBothBadPct =
      annotationsCount > 0 ? round((tieBothBadCount / annotationsCount) * 100, 1) : 0;
    const medianDurationSec = percentile(durationsSec, 0.5);
    const fastCount = durationsSec.filter((s) => s < 20).length;
    const medianNoteChars = percentile(noteLengths, 0.5);

    const cons = consensusByAnn.get(annotatorId) ?? { agreed: 0, total: 0 };
    const consensusRate = cons.total > 0 ? round((cons.agreed / cons.total) * 100, 1) : null;

    const sw = swapByAnn.get(annotatorId);
    const swapChecked = sw?.checkedCount ?? 0;
    const swapConsistent = sw?.consistentCount ?? 0;
    const swapRate = sw?.consistencyRate ?? null;

    const flags: AnnotatorQualityFlag[] = [];
    if (swapChecked > 0 && swapConsistent < swapChecked) {
      flags.push('swap_fail');
    }
    if (cons.total >= 5 && consensusRate !== null && consensusRate < 50) {
      flags.push('low_consensus');
    }
    if (
      annotationsCount >= 5 &&
      ((medianDurationSec > 0 && medianDurationSec < 25) ||
        (durationsSec.length > 0 && fastCount / durationsSec.length >= 0.3))
    ) {
      flags.push('fast_clicker');
    }
    if (decisiveCount >= 10 && Math.abs(leftBiasPct) >= 35) {
      flags.push('position_bias');
    }
    if (annotationsCount >= 5 && tieBothBadPct >= 30) {
      flags.push('high_tie');
    }

    rows.push({
      annotatorId,
      annotatorName: name,
      annotationsCount,
      ticketsCount: ticketsSet.size,
      consensusAgreed: cons.agreed,
      consensusTotal: cons.total,
      consensusRate,
      swapChecked,
      swapConsistent,
      swapRate,
      leftBiasPct,
      decisiveCount,
      tieBothBadCount,
      tieBothBadPct,
      medianDurationSec,
      fastCount,
      medianNoteChars,
      flags,
    });
  }

  // Highest-risk annotators first, then lowest consensus, then highest volume
  return rows.sort((a, b) => {
    if (b.flags.length !== a.flags.length) return b.flags.length - a.flags.length;
    const aSwapFail = a.flags.includes('swap_fail') ? 1 : 0;
    const bSwapFail = b.flags.includes('swap_fail') ? 1 : 0;
    if (bSwapFail !== aSwapFail) return bSwapFail - aSwapFail;
    const aCons = a.consensusRate ?? 101;
    const bCons = b.consensusRate ?? 101;
    if (aCons !== bCons) return aCons - bCons;
    return b.annotationsCount - a.annotationsCount || a.annotatorName.localeCompare(b.annotatorName);
  });
}

/**
 * Finds the most contested overlapped pairs (lowest leading-choice consensus %)
 * so admins can distinguish genuinely ambiguous slide pairs from noisy raters.
 */
export function computeContestedPairs(
  comparisons: readonly ComparisonRecord[],
  limit = 12,
): ContestedPairRow[] {
  const baseByPair = new Map<string, Map<string, ComparisonRecord>>();
  for (const c of comparisons) {
    if (c.isConsistencyCheck) continue;
    let map = baseByPair.get(c.matchPairId);
    if (!map) {
      map = new Map();
      baseByPair.set(c.matchPairId, map);
    }
    map.set(c.annotatorId, c);
  }

  const allOverlapped: ContestedPairRow[] = [];
  for (const [matchPairId, map] of baseByPair.entries()) {
    if (map.size < 2) continue;
    const recs = [...map.values()];
    const first = recs[0]!;
    let votesA = 0;
    let votesB = 0;
    let votesTie = 0;
    let votesBothBad = 0;
    for (const r of recs) {
      if (r.canonicalOverallChoice === 'A') votesA += 1;
      else if (r.canonicalOverallChoice === 'B') votesB += 1;
      else if (r.canonicalOverallChoice === 'tie') votesTie += 1;
      else votesBothBad += 1;
    }
    const raterCount = recs.length;
    const maxVotes = Math.max(votesA, votesB, votesTie, votesBothBad);
    const consensusPct = round((maxVotes / raterCount) * 100, 1);

    allOverlapped.push({
      matchPairId,
      matchId: first.matchId,
      matchName: first.matchName,
      domain: first.domain,
      promptTitle: first.promptTitle ?? first.domain,
      modelAName: first.modelAName,
      modelBName: first.modelBName,
      raterCount,
      votesA,
      votesB,
      votesTie,
      votesBothBad,
      consensusPct,
    });
  }

  // Prefer pairs with >= 3 raters when available so 1v1 splits don't crowd out 5v5 splits
  const hasRichOverlap = allOverlapped.some((p) => p.raterCount >= 3);
  const pool = hasRichOverlap
    ? allOverlapped.filter((p) => p.raterCount >= 3)
    : allOverlapped;

  return pool
    .filter((p) => p.consensusPct < 100)
    .sort((a, b) => a.consensusPct - b.consensusPct || b.raterCount - a.raterCount)
    .slice(0, limit);
}

const CHOICE_SORT_ORDER: Record<CanonicalOverallChoice, number> = {
  A: 0,
  B: 1,
  tie: 2,
  both_bad: 3,
};

/**
 * Summarizes canonical votes for a single match pair using the exact same
 * deduplicated non-consistency-check rule as computeContestedPairs().
 */
export function summarizePairAnnotations(
  rows: readonly PairAnnotationSummaryInput[],
): PairVoteSummary {
  const baseByAnnotator = new Map<string, PairAnnotationSummaryInput>();
  for (const r of rows) {
    if (r.isConsistencyCheck) continue;
    baseByAnnotator.set(r.annotatorId, r);
  }

  let votesA = 0;
  let votesB = 0;
  let votesTie = 0;
  let votesBothBad = 0;
  for (const r of baseByAnnotator.values()) {
    if (r.canonicalOverallChoice === 'A') votesA += 1;
    else if (r.canonicalOverallChoice === 'B') votesB += 1;
    else if (r.canonicalOverallChoice === 'tie') votesTie += 1;
    else votesBothBad += 1;
  }

  const raterCount = baseByAnnotator.size;
  const maxVotes = Math.max(votesA, votesB, votesTie, votesBothBad);
  const consensusPct = raterCount > 0 ? round((maxVotes / raterCount) * 100, 1) : null;

  return {
    raterCount,
    votesA,
    votesB,
    votesTie,
    votesBothBad,
    consensusPct,
  };
}

/**
 * Sorts pair annotations so rationales group cleanly by canonical vote (A, B, tie, both_bad),
 * primary votes before hidden swap consistency checks, then alphabetically by annotator name.
 */
export function sortPairAnnotations<T extends PairAnnotationSummaryInput>(
  rows: readonly T[],
): T[] {
  return [...rows].sort((a, b) => {
    const choiceDiff =
      CHOICE_SORT_ORDER[a.canonicalOverallChoice] - CHOICE_SORT_ORDER[b.canonicalOverallChoice];
    if (choiceDiff !== 0) return choiceDiff;
    if (a.isConsistencyCheck !== b.isConsistencyCheck) {
      return a.isConsistencyCheck ? 1 : -1;
    }
    return a.annotatorName.localeCompare(b.annotatorName);
  });
}

export function computeMatchHealthSummaries(
  matchesList: ReadonlyArray<{ id: string; name: string; status: string }>,
  ticketsList: ReadonlyArray<{ matchId: string; status: string }>,
  comparisons: readonly ComparisonRecord[],
): MatchHealthRow[] {
  const ticketsByMatch = new Map<string, Array<{ status: string }>>();
  for (const t of ticketsList) {
    const arr = ticketsByMatch.get(t.matchId) ?? [];
    arr.push(t);
    ticketsByMatch.set(t.matchId, arr);
  }

  const recordsByMatch = new Map<string, ComparisonRecord[]>();
  for (const r of comparisons) {
    const arr = recordsByMatch.get(r.matchId) ?? [];
    arr.push(r);
    recordsByMatch.set(r.matchId, arr);
  }

  return matchesList.map((m) => {
    const mTickets = ticketsByMatch.get(m.id) ?? [];
    const mRecs = recordsByMatch.get(m.id) ?? [];

    let inProgress = 0;
    let awaitingReview = 0;
    let approved = 0;
    let rejected = 0;
    let aborted = 0;
    let dropped = 0;
    for (const tk of mTickets) {
      if (tk.status === 'assigned' || tk.status === 'in_progress') inProgress += 1;
      else if (tk.status === 'submitted' || tk.status === 'in_review') awaitingReview += 1;
      else if (tk.status === 'approved') approved += 1;
      else if (tk.status === 'rejected') rejected += 1;
      else if (tk.status === 'aborted') aborted += 1;
      else if (tk.status === 'dropped') dropped += 1;
    }

    const totalTickets = mTickets.length;
    const activeTickets = totalTickets - aborted - dropped;
    const completedTickets = awaitingReview + approved + rejected;
    const completionPct =
      activeTickets > 0 ? round((completedTickets / activeTickets) * 100, 1) : 0;

    const agr = computeInterAnnotatorAgreement(mRecs, []);
    const sw = computeSwapConsistency(mRecs);
    const bias = computePositionBias(mRecs);
    const dur = computeDurationStats(mRecs);

    return {
      matchId: m.id,
      matchName: m.name,
      status: m.status,
      totalTickets,
      activeTickets,
      completedTickets,
      completionPct,
      inProgress,
      awaitingReview,
      approved,
      rejected,
      aborted,
      dropped,
      annotationsCount: mRecs.length,
      overlappedPairs: agr.overlappedPairCount,
      rawAgreement: agr.rawAgreement,
      krippendorffAlpha: agr.krippendorffAlphaNominal,
      swapChecked: sw.checkedPairCount,
      swapConsistent: sw.consistentCount,
      swapConsistencyRate: sw.consistencyRate,
      leftBiasPct: bias.overall.leftBiasPct,
      medianDurationSec: dur.medianSec,
    };
  });
}

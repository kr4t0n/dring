import type { WinRateMatrixDto } from '../../lib/api';

/**
 * Computes a shared [min, max] percentage domain (0–100) for the parallel
 * coordinates profile chart so every dimension axis shares the same scale,
 * preserves truthful slopes across dimensions, and always contains all values.
 */
export function computeParallelDomain(
  values: readonly (number | null | undefined)[],
): readonly [number, number] {
  const finite = values.filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v),
  );
  if (finite.length === 0) return [0, 100];

  const minVal = Math.min(...finite);
  const maxVal = Math.max(...finite);
  let floor = Math.max(0, Math.floor((minVal - 5) / 10) * 10);
  let ceil = Math.min(100, Math.ceil((maxVal + 5) / 10) * 10);

  if (ceil - floor < 20) {
    const mid = Math.round((minVal + maxVal) / 20) * 10;
    floor = Math.max(0, Math.min(80, mid - 10));
    ceil = Math.min(100, floor + 20);
  }

  return [floor, ceil];
}

export interface PairwiseMatchupSummary {
  opponent: string;
  winRate: number;
  wins: number;
  losses: number;
  ties: number;
  total: number;
}

export interface ModelPairwiseSummary {
  modelName: string;
  faced: number;
  totalOpponents: number;
  leads: number;
  trails: number;
  splits: number;
  best: PairwiseMatchupSummary | null;
  toughest: PairwiseMatchupSummary | null;
}

/**
 * Summarizes an N×N pairwise win-rate matrix into one fixed-width row per model
 * (head-to-head opponent record, strongest matchup, and toughest matchup) so the
 * footnote table stays compact and readable regardless of model count.
 */
export function computePairwiseSummaries(
  winRateMatrix: WinRateMatrixDto,
): ModelPairwiseSummary[] {
  const { models, matrix, counts } = winRateMatrix;
  const totalOpponents = Math.max(0, models.length - 1);

  return models.map((modelName, rIdx) => {
    const matchups: PairwiseMatchupSummary[] = [];
    let leads = 0;
    let trails = 0;
    let splits = 0;

    for (let cIdx = 0; cIdx < models.length; cIdx += 1) {
      if (cIdx === rIdx) continue;
      const cell = counts[rIdx]?.[cIdx];
      const pct = matrix[rIdx]?.[cIdx];
      if (!cell || cell.total <= 0 || typeof pct !== 'number' || !Number.isFinite(pct)) {
        continue;
      }

      if (cell.wins > cell.losses) leads += 1;
      else if (cell.wins < cell.losses) trails += 1;
      else splits += 1;

      matchups.push({
        opponent: models[cIdx]!,
        winRate: pct,
        wins: cell.wins,
        losses: cell.losses,
        ties: cell.ties,
        total: cell.total,
      });
    }

    let best: PairwiseMatchupSummary | null = null;
    let toughest: PairwiseMatchupSummary | null = null;

    if (matchups.length === 1) {
      const only = matchups[0]!;
      if (only.wins >= only.losses) {
        best = only;
      } else {
        toughest = only;
      }
    } else if (matchups.length >= 2) {
      best = [...matchups].sort((a, b) => b.winRate - a.winRate || b.total - a.total)[0] ?? null;
      toughest =
        matchups
          .filter((m) => m.opponent !== best?.opponent)
          .sort((a, b) => a.winRate - b.winRate || b.total - a.total)[0] ?? null;
    }

    return {
      modelName,
      faced: matchups.length,
      totalOpponents,
      leads,
      trails,
      splits,
      best,
      toughest,
    };
  });
}

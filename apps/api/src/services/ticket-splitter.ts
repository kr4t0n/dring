import type { DisplayOrder, MatchType, SplitConfig } from '@dring/shared';

export interface CandidateArtifact {
  id: string;
  taskId: string;
  promptId: string;
  modelId: string;
  trial: number;
  domain: string;
}

export interface CanonicalPair {
  taskId: string;
  promptId: string;
  artifactAId: string;
  artifactBId: string;
  domain: string;
}

export interface PlannedTicketItem {
  matchPairId: string;
  itemOrder: number;
  displayOrder: DisplayOrder;
  isConsistencyCheck: boolean;
}

export interface PlannedTicket {
  sequenceNumber: number;
  layerIndex: number;
  items: PlannedTicketItem[];
}

export interface TicketSplitResult {
  tickets: PlannedTicket[];
  summary: {
    pairCount: number;
    ticketCount: number;
    ticketsPerLayer: number;
    totalItems: number;
    baseItems: number;
    consistencyCheckItems: number;
    abCount: number;
    baCount: number;
    overlapCount: number;
  };
}

/** Deterministic Mulberry32 PRNG */
export function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleInPlace<T>(arr: T[], rng: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

export function buildCanonicalMatchPairs(
  artifacts: readonly CandidateArtifact[],
  options: {
    matchType: MatchType;
    includeSameModelTrials?: boolean;
    maxPairs?: number;
  },
): CanonicalPair[] {
  const groups = new Map<string, CandidateArtifact[]>();
  for (const art of artifacts) {
    const key = `${art.taskId}::${art.promptId}`;
    const list = groups.get(key) ?? [];
    list.push(art);
    groups.set(key, list);
  }

  const pairsByGroup: CanonicalPair[][] = [];

  for (const group of groups.values()) {
    const sorted = [...group].sort((a, b) => a.id.localeCompare(b.id));
    const groupPairs: CanonicalPair[] = [];

    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        const a = sorted[i]!;
        const b = sorted[j]!;

        if (options.matchType === 'same_model_trials') {
          if (a.modelId !== b.modelId || a.trial === b.trial) {
            continue;
          }
        } else {
          if (a.modelId === b.modelId && !options.includeSameModelTrials) {
            continue;
          }
        }

        // Canonical ordering: artifactAId < artifactBId (guaranteed since sorted ascending)
        groupPairs.push({
          taskId: a.taskId,
          promptId: a.promptId,
          artifactAId: a.id,
          artifactBId: b.id,
          domain: a.domain,
        });
      }
    }

    if (groupPairs.length > 0) {
      pairsByGroup.push(groupPairs);
    }
  }

  // Round-robin stratify across task/prompt groups so maxPairs preserves balanced coverage
  const stratified: CanonicalPair[] = [];
  const maxGroupLen = pairsByGroup.reduce((m, g) => Math.max(m, g.length), 0);
  for (let idx = 0; idx < maxGroupLen; idx++) {
    for (const groupPairs of pairsByGroup) {
      const candidate = groupPairs[idx];
      if (candidate) {
        stratified.push(candidate);
        if (options.maxPairs && stratified.length >= options.maxPairs) {
          return stratified;
        }
      }
    }
  }

  return stratified;
}

/**
 * Splits canonical match pairs into `overlapCount` disjoint coverage layers of tickets.
 *
 * Key invariants:
 * 1. Every `matchPairId` appears exactly once in each layer (`overlapCount` distinct tickets total).
 * 2. Any single annotator can complete an entire layer of tickets with zero self-overlap.
 * 3. Across layers, `displayOrder` balances AB vs BA (exact alternation when `positionSwapRatio === 0.5`).
 * 4. Optional `intraRepeatRatio` injects opposite-orientation consistency checks spaced apart inside each ticket.
 */
export function splitMatchPairsIntoTickets(
  matchPairIds: readonly string[],
  config: SplitConfig,
): TicketSplitResult {
  if (matchPairIds.length === 0) {
    throw new Error('Cannot split empty matchPairIds into tickets');
  }

  const rng = createRng(config.seed ?? 42);
  const ticketSize = Math.max(1, config.ticketSize);
  const overlapCount = Math.max(1, config.overlapCount);
  const swapRatio = Math.min(1, Math.max(0, config.positionSwapRatio));
  const intraRepeatRatio = Math.min(0.5, Math.max(0, config.intraRepeatRatio));
  const consistencyCheckScope = config.consistencyCheckScope ?? 'within_ticket';

  const uniquePairIds = [...new Set(matchPairIds)];
  const ticketsPerLayer = Math.max(1, Math.ceil(uniquePairIds.length / ticketSize));

  // Precompute per-pair orientations across layers so each pair is balanced across overlaps
  const pairOrientations = new Map<string, DisplayOrder[]>();
  const basePairOrder = shuffleInPlace([...uniquePairIds], rng);
  basePairOrder.forEach((pairId, pairIndex) => {
    const orders: DisplayOrder[] = [];
    for (let layer = 0; layer < overlapCount; layer++) {
      if (swapRatio === 0) {
        orders.push('AB');
      } else if (swapRatio === 1) {
        orders.push('BA');
      } else if (swapRatio === 0.5) {
        orders.push((pairIndex + layer) % 2 === 0 ? 'AB' : 'BA');
      } else {
        orders.push(rng() < swapRatio ? 'BA' : 'AB');
      }
    }
    pairOrientations.set(pairId, orders);
  });

  const plannedTickets: PlannedTicket[] = [];
  let sequenceCounter = 1;
  let totalItems = 0;
  let baseItemsTotal = 0;
  let consistencyCheckTotal = 0;
  let totalAb = 0;
  let totalBa = 0;

  for (let layer = 0; layer < overlapCount; layer++) {
    const layerPairs = shuffleInPlace([...uniquePairIds], rng);

    // Partition layerPairs evenly across `ticketsPerLayer` buckets
    const layerBuckets: Array<Array<{ matchPairId: string; displayOrder: DisplayOrder }>> =
      Array.from({ length: ticketsPerLayer }, () => []);

    layerPairs.forEach((pairId, idx) => {
      const bucketIdx = idx % ticketsPerLayer;
      const displayOrder = pairOrientations.get(pairId)![layer]!;
      layerBuckets[bucketIdx]!.push({ matchPairId: pairId, displayOrder });
    });

    const nonEmptyBuckets = layerBuckets.filter((b) => b.length > 0);
    const useCrossTicketChecks =
      consistencyCheckScope === 'cross_ticket' && nonEmptyBuckets.length >= 2;

    if (useCrossTicketChecks) {
      const bucketCount = nonEmptyBuckets.length;
      const offset = Math.max(1, Math.floor(bucketCount / 2));
      const shuffledBuckets = nonEmptyBuckets.map((baseItems) =>
        shuffleInPlace([...baseItems], rng),
      );
      const incomingChecks: Array<
        Array<{ matchPairId: string; displayOrder: DisplayOrder; isConsistencyCheck: boolean }>
      > = Array.from({ length: bucketCount }, () => []);

      for (let b = 0; b < bucketCount; b++) {
        const shuffledBase = shuffledBuckets[b]!;
        const checkCount = Math.min(
          shuffledBase.length,
          Math.floor(shuffledBase.length * intraRepeatRatio),
        );
        const candidateIndices = Array.from({ length: shuffledBase.length }, (_, i) => i);
        shuffleInPlace(candidateIndices, rng);

        const targetBucketIdx = (b + offset) % bucketCount;
        for (let c = 0; c < checkCount; c++) {
          const source = shuffledBase[candidateIndices[c]!]!;
          const swappedOrder: DisplayOrder = source.displayOrder === 'AB' ? 'BA' : 'AB';
          incomingChecks[targetBucketIdx]!.push({
            matchPairId: source.matchPairId,
            displayOrder: swappedOrder,
            isConsistencyCheck: true,
          });
        }
      }

      for (let b = 0; b < bucketCount; b++) {
        const combined: Array<{
          matchPairId: string;
          displayOrder: DisplayOrder;
          isConsistencyCheck: boolean;
        }> = [
          ...shuffledBuckets[b]!.map((item) => ({
            matchPairId: item.matchPairId,
            displayOrder: item.displayOrder,
            isConsistencyCheck: false,
          })),
          ...incomingChecks[b]!,
        ];
        shuffleInPlace(combined, rng);

        const numbered: PlannedTicketItem[] = combined.map((item, itemOrder) => {
          totalItems += 1;
          if (item.isConsistencyCheck) consistencyCheckTotal += 1;
          else baseItemsTotal += 1;
          if (item.displayOrder === 'AB') totalAb += 1;
          else totalBa += 1;

          return {
            matchPairId: item.matchPairId,
            itemOrder,
            displayOrder: item.displayOrder,
            isConsistencyCheck: item.isConsistencyCheck,
          };
        });

        plannedTickets.push({
          sequenceNumber: sequenceCounter++,
          layerIndex: layer,
          items: numbered,
        });
      }
      continue;
    }

    for (const baseItems of nonEmptyBuckets) {
      const shuffledBase = shuffleInPlace([...baseItems], rng);
      const checkCount = Math.min(
        shuffledBase.length,
        Math.floor(shuffledBase.length * intraRepeatRatio),
      );

      const items: Array<{
        matchPairId: string;
        displayOrder: DisplayOrder;
        isConsistencyCheck: boolean;
      }> = shuffledBase.map((item) => ({
        matchPairId: item.matchPairId,
        displayOrder: item.displayOrder,
        isConsistencyCheck: false,
      }));

      const minGap = Math.max(1, Math.floor(shuffledBase.length / 3));
      const candidateIndices = Array.from({ length: shuffledBase.length }, (_, i) => i);
      shuffleInPlace(candidateIndices, rng);

      for (let c = 0; c < checkCount; c++) {
        const source = shuffledBase[candidateIndices[c]!]!;
        const swappedOrder: DisplayOrder = source.displayOrder === 'AB' ? 'BA' : 'AB';

        const currentSourcePos = items.findIndex(
          (it) => !it.isConsistencyCheck && it.matchPairId === source.matchPairId,
        );
        const preferredPos =
          currentSourcePos + minGap + 1 <= items.length
            ? items.length
            : Math.max(0, currentSourcePos - minGap);

        items.splice(preferredPos, 0, {
          matchPairId: source.matchPairId,
          displayOrder: swappedOrder,
          isConsistencyCheck: true,
        });
      }

      const numbered: PlannedTicketItem[] = items.map((item, itemOrder) => {
        totalItems += 1;
        if (item.isConsistencyCheck) consistencyCheckTotal += 1;
        else baseItemsTotal += 1;
        if (item.displayOrder === 'AB') totalAb += 1;
        else totalBa += 1;

        return {
          matchPairId: item.matchPairId,
          itemOrder,
          displayOrder: item.displayOrder,
          isConsistencyCheck: item.isConsistencyCheck,
        };
      });

      plannedTickets.push({
        sequenceNumber: sequenceCounter++,
        layerIndex: layer,
        items: numbered,
      });
    }
  }

  return {
    tickets: plannedTickets,
    summary: {
      pairCount: uniquePairIds.length,
      ticketCount: plannedTickets.length,
      ticketsPerLayer,
      totalItems,
      baseItems: baseItemsTotal,
      consistencyCheckItems: consistencyCheckTotal,
      abCount: totalAb,
      baCount: totalBa,
      overlapCount,
    },
  };
}

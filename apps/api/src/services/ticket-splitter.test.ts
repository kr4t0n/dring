import { describe, expect, it } from 'vitest';
import {
  buildCanonicalMatchPairs,
  splitMatchPairsIntoTickets,
  type CandidateArtifact,
} from './ticket-splitter.js';

describe('buildCanonicalMatchPairs', () => {
  const sampleArtifacts: CandidateArtifact[] = [
    { id: '00000000-0000-4000-8000-000000000001', taskId: 't1', promptId: 'p1', modelId: 'm1', trial: 1, domain: 'marketing' },
    { id: '00000000-0000-4000-8000-000000000002', taskId: 't1', promptId: 'p1', modelId: 'm1', trial: 2, domain: 'marketing' },
    { id: '00000000-0000-4000-8000-000000000003', taskId: 't1', promptId: 'p1', modelId: 'm2', trial: 1, domain: 'marketing' },
    { id: '00000000-0000-4000-8000-000000000004', taskId: 't2', promptId: 'p2', modelId: 'm1', trial: 1, domain: 'education' },
    { id: '00000000-0000-4000-8000-000000000005', taskId: 't2', promptId: 'p2', modelId: 'm2', trial: 1, domain: 'education' },
  ];

  it('builds cross-model canonical pairs ordered artifactAId < artifactBId', () => {
    const pairs = buildCanonicalMatchPairs(sampleArtifacts, {
      matchType: 'multi_model_pool',
      includeSameModelTrials: false,
    });
    expect(pairs).toHaveLength(3);
    for (const pair of pairs) {
      expect(pair.artifactAId < pair.artifactBId).toBe(true);
    }
  });

  it('builds same-model trial pairs when matchType is same_model_trials', () => {
    const pairs = buildCanonicalMatchPairs(sampleArtifacts, {
      matchType: 'same_model_trials',
    });
    expect(pairs).toHaveLength(1);
    expect(pairs[0]?.artifactAId).toBe('00000000-0000-4000-8000-000000000001');
    expect(pairs[0]?.artifactBId).toBe('00000000-0000-4000-8000-000000000002');
  });

  it('stratifies across tasks when maxPairs truncates the pool', () => {
    const pairs = buildCanonicalMatchPairs(sampleArtifacts, {
      matchType: 'multi_model_pool',
      includeSameModelTrials: false,
      maxPairs: 2,
    });
    expect(pairs).toHaveLength(2);
    expect(new Set(pairs.map((p) => p.domain))).toEqual(new Set(['marketing', 'education']));
  });
});

describe('splitMatchPairsIntoTickets', () => {
  const makePairIds = (n: number) => Array.from({ length: n }, (_, i) => `pair-${i + 1}`);

  it('replicates each pair across overlapCount distinct tickets with balanced AB/BA', () => {
    const pairIds = makePairIds(20);
    const result = splitMatchPairsIntoTickets(pairIds, {
      ticketSize: 10,
      overlapCount: 2,
      positionSwapRatio: 0.5,
      intraRepeatRatio: 0,
      seed: 123,
    });

    expect(result.summary.ticketCount).toBe(4);
    expect(result.summary.baseItems).toBe(40);
    expect(result.summary.abCount).toBe(20);
    expect(result.summary.baCount).toBe(20);

    // Every pair appears in exactly 2 distinct tickets: once AB, once BA
    const appearances = new Map<string, Array<{ ticketSeq: number; order: string }>>();
    for (const ticket of result.tickets) {
      const seenInTicket = new Set<string>();
      for (const item of ticket.items) {
        expect(seenInTicket.has(item.matchPairId)).toBe(false);
        seenInTicket.add(item.matchPairId);
        const list = appearances.get(item.matchPairId) ?? [];
        list.push({ ticketSeq: ticket.sequenceNumber, order: item.displayOrder });
        appearances.set(item.matchPairId, list);
      }
    }

    for (const pairId of pairIds) {
      const list = appearances.get(pairId) ?? [];
      expect(list).toHaveLength(2);
      expect(new Set(list.map((a) => a.ticketSeq)).size).toBe(2);
      expect(new Set(list.map((a) => a.order))).toEqual(new Set(['AB', 'BA']));
    }
  });

  it('guarantees distinct tickets for overlap even when pairCount < ticketSize', () => {
    const pairIds = makePairIds(4);
    const result = splitMatchPairsIntoTickets(pairIds, {
      ticketSize: 10,
      overlapCount: 3,
      positionSwapRatio: 0.5,
      intraRepeatRatio: 0,
      seed: 7,
    });

    expect(result.summary.ticketCount).toBe(3);
    for (const ticket of result.tickets) {
      const basePairs = ticket.items.filter((i) => !i.isConsistencyCheck).map((i) => i.matchPairId);
      expect(new Set(basePairs).size).toBe(basePairs.length);
    }
  });

  it('injects opposite-orientation intra-annotator consistency checks spaced apart', () => {
    const pairIds = makePairIds(18);
    const result = splitMatchPairsIntoTickets(pairIds, {
      ticketSize: 9,
      overlapCount: 2,
      positionSwapRatio: 0.5,
      intraRepeatRatio: 0.2,
      seed: 99,
    });

    expect(result.summary.consistencyCheckItems).toBeGreaterThan(0);

    for (const ticket of result.tickets) {
      const checks = ticket.items.filter((i) => i.isConsistencyCheck);
      for (const check of checks) {
        const base = ticket.items.find(
          (i) => !i.isConsistencyCheck && i.matchPairId === check.matchPairId,
        );
        expect(base).toBeDefined();
        expect(check.displayOrder).not.toBe(base!.displayOrder);
        expect(Math.abs(check.itemOrder - base!.itemOrder)).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('partitions tickets into disjoint overlap layers so 2 annotators can cover 100% of pairs with zero self-overlap', () => {
    const pairIds = makePairIds(24);
    const result = splitMatchPairsIntoTickets(pairIds, {
      ticketSize: 8,
      overlapCount: 2,
      positionSwapRatio: 0.5,
      intraRepeatRatio: 0.125,
      seed: 2026,
    });

    expect(result.summary.ticketsPerLayer).toBe(3);
    expect(result.summary.ticketCount).toBe(6);

    const layer0Pairs = result.tickets
      .filter((t) => t.layerIndex === 0)
      .flatMap((t) => t.items.filter((i) => !i.isConsistencyCheck).map((i) => i.matchPairId));
    const layer1Pairs = result.tickets
      .filter((t) => t.layerIndex === 1)
      .flatMap((t) => t.items.filter((i) => !i.isConsistencyCheck).map((i) => i.matchPairId));

    expect(layer0Pairs).toHaveLength(24);
    expect(new Set(layer0Pairs).size).toBe(24);
    expect(layer1Pairs).toHaveLength(24);
    expect(new Set(layer1Pairs).size).toBe(24);
  });

  it('places cross-ticket consistency checks into a different ticket in the same layer with opposite orientation', () => {
    const pairIds = makePairIds(36);
    const result = splitMatchPairsIntoTickets(pairIds, {
      ticketSize: 9,
      overlapCount: 2,
      positionSwapRatio: 0.5,
      intraRepeatRatio: 0.12,
      consistencyCheckScope: 'cross_ticket',
      seed: 2026,
    });

    expect(result.summary.ticketsPerLayer).toBe(4);
    expect(result.summary.ticketCount).toBe(8);
    expect(result.summary.consistencyCheckItems).toBe(8);

    for (let layer = 0; layer < 2; layer++) {
      const layerTickets = result.tickets.filter((t) => t.layerIndex === layer);
      const baseByPair = new Map<string, { ticketSeq: number; order: string }>();

      for (const ticket of layerTickets) {
        // No pair should ever appear twice within the same ticket
        const seenInTicket = new Set<string>();
        for (const item of ticket.items) {
          expect(seenInTicket.has(item.matchPairId)).toBe(false);
          seenInTicket.add(item.matchPairId);
          if (!item.isConsistencyCheck) {
            baseByPair.set(item.matchPairId, {
              ticketSeq: ticket.sequenceNumber,
              order: item.displayOrder,
            });
          }
        }
      }

      for (const ticket of layerTickets) {
        const checks = ticket.items.filter((i) => i.isConsistencyCheck);
        expect(checks).toHaveLength(1);
        for (const check of checks) {
          const base = baseByPair.get(check.matchPairId);
          expect(base).toBeDefined();
          expect(base!.ticketSeq).not.toBe(ticket.sequenceNumber);
          expect(check.displayOrder).not.toBe(base!.order);
        }
      }
    }
  });

  it('produces identical output for the same seed', () => {
    const pairIds = makePairIds(12);
    const cfg = { ticketSize: 6, overlapCount: 2, positionSwapRatio: 0.5, intraRepeatRatio: 0.15, seed: 2026 };
    expect(splitMatchPairsIntoTickets(pairIds, cfg)).toEqual(splitMatchPairsIntoTickets(pairIds, cfg));
  });
});

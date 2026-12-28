import { AnalyticsFilterQuerySchema, DEFAULT_SLIDES_RUBRIC_DIMENSIONS } from '@dring/shared';
import { and, eq, gte, inArray, lte } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { DbClient } from '../db/index.js';
import {
  annotations,
  artifacts,
  matches,
  matchPairs,
  models,
  tasks,
  ticketItems,
  tickets,
  users,
} from '../db/schema.js';
import { requireAnyRole } from '../plugins/auth.js';
import {
  computeDimensionProfiles,
  computeDomainRankings,
  computeModelLeaderboard,
  computeWinRateMatrix,
  type ComparisonRecord,
} from '../services/analytics.js';

export async function loadComparisonRecords(
  db: DbClient,
  filters: {
    domain?: string;
    matchId?: string;
    matchIds?: readonly string[];
    includeUnapproved?: boolean;
    from?: string;
    to?: string;
  },
): Promise<ComparisonRecord[]> {
  if (!filters.matchId && filters.matchIds && filters.matchIds.length === 0) {
    return [];
  }

  const allowedTicketStatuses = filters.includeUnapproved
    ? (['submitted', 'in_review', 'approved', 'rejected'] as const)
    : (['approved'] as const);

  const conditions = [
    eq(annotations.isDraft, false),
    inArray(tickets.status, [...allowedTicketStatuses]),
  ];

  if (filters.matchId) {
    conditions.push(eq(annotations.matchId, filters.matchId));
  } else if (filters.matchIds && filters.matchIds.length > 0) {
    conditions.push(inArray(annotations.matchId, [...filters.matchIds]));
  }
  if (filters.domain) {
    conditions.push(eq(tasks.domain, filters.domain));
  }
  if (filters.from) {
    conditions.push(gte(annotations.submittedAt, new Date(filters.from)));
  }
  if (filters.to) {
    conditions.push(lte(annotations.submittedAt, new Date(filters.to)));
  }

  const rows = await db
    .select({
      annotation: annotations,
      ticket: tickets,
      ticketItem: ticketItems,
      match: matches,
      matchPair: matchPairs,
      task: tasks,
      annotator: {
        id: users.id,
        name: users.name,
      },
    })
    .from(annotations)
    .innerJoin(tickets, eq(annotations.ticketId, tickets.id))
    .innerJoin(ticketItems, eq(annotations.ticketItemId, ticketItems.id))
    .innerJoin(matches, eq(annotations.matchId, matches.id))
    .innerJoin(matchPairs, eq(annotations.matchPairId, matchPairs.id))
    .innerJoin(tasks, eq(matchPairs.taskId, tasks.id))
    .innerJoin(users, eq(annotations.annotatorId, users.id))
    .where(and(...conditions));

  // Keep only the latest revision matching the ticket's active approved/reviewed revision
  const latestRevisionRows = rows.filter(({ annotation, ticket }) => {
    const targetRev =
      ticket.status === 'rejected' ? Math.max(1, ticket.revision - 1) : ticket.revision;
    return annotation.revision === targetRev;
  });

  if (latestRevisionRows.length === 0) return [];

  const artifactIds = [
    ...new Set(
      latestRevisionRows.flatMap(({ matchPair }) => [
        matchPair.artifactAId,
        matchPair.artifactBId,
      ]),
    ),
  ];

  const artRows = await db
    .select({
      id: artifacts.id,
      modelId: artifacts.modelId,
      trial: artifacts.trial,
      modelName: models.name,
    })
    .from(artifacts)
    .innerJoin(models, eq(artifacts.modelId, models.id))
    .where(inArray(artifacts.id, artifactIds));

  const artMap = new Map(artRows.map((a) => [a.id, a]));

  const records: ComparisonRecord[] = [];
  for (const row of latestRevisionRows) {
    const artA = artMap.get(row.matchPair.artifactAId);
    const artB = artMap.get(row.matchPair.artifactBId);
    if (!artA || !artB) continue;

    records.push({
      matchId: row.match.id,
      matchName: row.match.name,
      matchPairId: row.matchPair.id,
      ticketId: row.ticket.id,
      ticketItemId: row.ticketItem.id,
      annotatorId: row.annotator.id,
      annotatorName: row.annotator.name,
      domain: row.task.domain,
      modelAId: artA.modelId,
      modelAName: artA.modelName,
      trialA: artA.trial,
      modelBId: artB.modelId,
      modelBName: artB.modelName,
      trialB: artB.trial,
      displayOrder: row.ticketItem.displayOrder,
      isConsistencyCheck: row.ticketItem.isConsistencyCheck,
      rawOverallChoice: row.annotation.rawOverallChoice,
      canonicalOverallChoice: row.annotation.canonicalOverallChoice,
      canonicalDimensionScores: row.annotation.canonicalDimensionScores,
      timeSpentMs: row.annotation.timeSpentMs,
      promptTitle: row.task.title,
      noteLength: row.annotation.note.trim().length,
    });
  }

  return records;
}

export function registerBenchmarkRoutes(app: FastifyInstance, db: DbClient): void {
  app.get('/api/benchmark', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['viewer', 'admin']);
    if (!caller) return;

    const parsed = AnalyticsFilterQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid benchmark filters' });
    }

    // Viewers always see official approved-only data; admins may optionally toggle unapproved
    const includeUnapproved = caller.roles.includes('admin') && parsed.data.includeUnapproved;
    const records = await loadComparisonRecords(db, {
      domain: parsed.data.domain,
      matchId: parsed.data.matchId,
      includeUnapproved,
      from: parsed.data.from,
      to: parsed.data.to,
    });

    const baseRecords = records.filter((r) => !r.isConsistencyCheck);
    const leaderboard = computeModelLeaderboard(records);
    const orderedModels = leaderboard.map((r) => r.modelName);
    const winRateMatrix = computeWinRateMatrix(records, orderedModels);

    const dimensions = DEFAULT_SLIDES_RUBRIC_DIMENSIONS.map((d) => d.key);
    const dimensionProfiles = computeDimensionProfiles(records, dimensions, orderedModels);
    const domainRankings = computeDomainRankings(records);

    // Same-model trial variance summary
    const sameModelTrials = baseRecords.filter((r) => r.modelAId === r.modelBId);
    const trialVarianceByModel = new Map<
      string,
      { modelName: string; total: number; decisive: number; ties: number; bothBad: number }
    >();
    for (const r of sameModelTrials) {
      const entry = trialVarianceByModel.get(r.modelAName) ?? {
        modelName: r.modelAName,
        total: 0,
        decisive: 0,
        ties: 0,
        bothBad: 0,
      };
      entry.total += 1;
      if (r.canonicalOverallChoice === 'A' || r.canonicalOverallChoice === 'B') entry.decisive += 1;
      else if (r.canonicalOverallChoice === 'tie') entry.ties += 1;
      else entry.bothBad += 1;
      trialVarianceByModel.set(r.modelAName, entry);
    }

    return reply.send({
      summary: {
        totalApprovedComparisons: baseRecords.length,
        uniquePairsEvaluated: new Set(baseRecords.map((r) => r.matchPairId)).size,
        modelsRanked: leaderboard.length,
        domainsCovered: domainRankings.length,
        includeUnapproved,
      },
      leaderboard,
      winRateMatrix,
      dimensions: DEFAULT_SLIDES_RUBRIC_DIMENSIONS,
      dimensionProfiles,
      domainRankings,
      sameModelTrialVariance: [...trialVarianceByModel.values()],
    });
  });
}

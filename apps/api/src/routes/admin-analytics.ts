import { AnalyticsFilterQuerySchema, DEFAULT_SLIDES_RUBRIC_DIMENSIONS } from '@dring/shared';
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { DbClient } from '../db/index.js';
import {
  annotations,
  artifacts,
  matches,
  matchPairs,
  models,
  prompts,
  rubricTemplates,
  tasks,
  ticketItems,
  ticketReviews,
  tickets,
  users,
} from '../db/schema.js';
import { requireAnyRole } from '../plugins/auth.js';
import {
  computeAnnotatorQuality,
  computeChoiceBreakdown,
  computeContestedPairs,
  computeDurationStats,
  computeInterAnnotatorAgreement,
  computeMatchHealthSummaries,
  computePositionBias,
  computeSwapConsistency,
  sortPairAnnotations,
  summarizePairAnnotations,
} from '../services/analytics.js';
import { reconcileMatchLifecycles } from '../services/match-lifecycle.js';
import type { S3Service } from '../services/s3.js';
import { signPreviewManifest } from './artifacts.js';
import { loadComparisonRecords } from './benchmark.js';

const PairInspectParamsSchema = z.object({
  pairId: z.string().uuid(),
});

const PairInspectQuerySchema = z.object({
  includeUnapproved: z
    .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
    .transform((v) => v === true || v === 'true' || v === '1')
    .default(false),
});

export function registerAdminAnalyticsRoutes(
  app: FastifyInstance,
  db: DbClient,
  s3: S3Service,
): void {
  app.get('/api/admin/analytics', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['admin']);
    if (!caller) return;

    const parsed = AnalyticsFilterQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid analytics filters' });
    }

    await reconcileMatchLifecycles(db);

    const [records, allTickets, allMatches, allReviews] = await Promise.all([
      loadComparisonRecords(db, {
        domain: parsed.data.domain,
        matchId: parsed.data.matchId,
        includeUnapproved: parsed.data.includeUnapproved,
        from: parsed.data.from,
        to: parsed.data.to,
      }),
      parsed.data.matchId
        ? db.select().from(tickets).where(eq(tickets.matchId, parsed.data.matchId))
        : db.select().from(tickets),
      parsed.data.matchId
        ? db
            .select({ id: matches.id, name: matches.name, status: matches.status })
            .from(matches)
            .where(eq(matches.id, parsed.data.matchId))
        : db
            .select({ id: matches.id, name: matches.name, status: matches.status })
            .from(matches)
            .orderBy(desc(matches.createdAt)),
      db
        .select({
          review: ticketReviews,
          reviewerName: users.name,
        })
        .from(ticketReviews)
        .innerJoin(users, eq(ticketReviews.reviewerId, users.id)),
    ]);

    const dimensions = DEFAULT_SLIDES_RUBRIC_DIMENSIONS.map((d) => d.key);
    const agreement = computeInterAnnotatorAgreement(records, dimensions);
    const swapConsistency = computeSwapConsistency(records);
    const positionBias = computePositionBias(records);
    const choiceBreakdown = computeChoiceBreakdown(records);
    const durationStats = computeDurationStats(records);
    const annotatorQuality = computeAnnotatorQuality(records);
    const contestedPairs = computeContestedPairs(records, 12);
    const matchSummaries = computeMatchHealthSummaries(allMatches, allTickets, records);

    const activeTicketIdSet = new Set(
      allTickets.filter((t) => t.status !== 'aborted' && t.status !== 'dropped').map((t) => t.id),
    );
    const filteredReviews = allReviews.filter(
      (r) => activeTicketIdSet.has(r.review.ticketId) && r.review.decision !== 'aborted',
    );
    const approvedCount = filteredReviews.filter((r) => r.review.decision === 'approved').length;
    const rejectedCount = filteredReviews.filter((r) => r.review.decision === 'rejected').length;

    const statusCounts: Record<string, number> = {};
    for (const t of allTickets) {
      statusCounts[t.status] = (statusCounts[t.status] ?? 0) + 1;
    }

    const activeTicketsCount = activeTicketIdSet.size;
    const completedTicketsCount = allTickets.filter(
      (t) =>
        t.status === 'submitted' ||
        t.status === 'in_review' ||
        t.status === 'approved' ||
        t.status === 'rejected',
    ).length;

    return reply.send({
      overview: {
        totalAnnotations: records.length,
        totalTickets: allTickets.length,
        activeTickets: activeTicketsCount,
        completedTickets: completedTicketsCount,
        completionPct:
          activeTicketsCount > 0
            ? Math.round((completedTicketsCount / activeTicketsCount) * 1000) / 10
            : 0,
        ticketStatusCounts: statusCounts,
        approvedReviews: approvedCount,
        rejectedReviews: rejectedCount,
        approvalRate:
          approvedCount + rejectedCount > 0
            ? Math.round((approvedCount / (approvedCount + rejectedCount)) * 1000) / 10
            : null,
        medianDurationSec: durationStats.medianSec,
        flaggedAnnotatorsCount: annotatorQuality.filter((a) => a.flags.length > 0).length,
        activeAnnotatorsCount: annotatorQuality.length,
      },
      agreement,
      swapConsistency,
      positionBias,
      choiceBreakdown,
      durationStats,
      durationBins: durationStats.bins.map((b) => ({ label: b.label, count: b.count })),
      matchSummaries,
      annotatorQuality,
      contestedPairs,
    });
  });

  /**
   * Unblinded Admin pair inspector for contested pairs / disagreement hotspots:
   * returns presigned slide previews for Artifact A and Artifact B, full prompt text,
   * vote split summary, and every annotator's canonical vote, dimension scores, and rationale.
   */
  app.get('/api/admin/analytics/pairs/:pairId', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['admin']);
    if (!caller) return;

    const paramsParsed = PairInspectParamsSchema.safeParse(request.params);
    if (!paramsParsed.success) {
      return reply.code(400).send({ error: 'Invalid pairId' });
    }

    const queryParsed = PairInspectQuerySchema.safeParse(request.query);
    if (!queryParsed.success) {
      return reply.code(400).send({ error: 'Invalid pair inspection filters' });
    }

    const { pairId } = paramsParsed.data;
    const { includeUnapproved } = queryParsed.data;

    const pairRows = await db
      .select({
        pair: matchPairs,
        match: {
          id: matches.id,
          name: matches.name,
          status: matches.status,
        },
        rubric: {
          id: rubricTemplates.id,
          name: rubricTemplates.name,
          dimensions: rubricTemplates.dimensions,
        },
        task: {
          id: tasks.id,
          externalKey: tasks.externalKey,
          domain: tasks.domain,
          title: tasks.title,
          category: tasks.category,
          dataset: tasks.dataset,
        },
        prompt: {
          id: prompts.id,
          version: prompts.version,
          promptText: prompts.promptText,
        },
      })
      .from(matchPairs)
      .innerJoin(matches, eq(matchPairs.matchId, matches.id))
      .innerJoin(rubricTemplates, eq(matches.rubricTemplateId, rubricTemplates.id))
      .innerJoin(tasks, eq(matchPairs.taskId, tasks.id))
      .innerJoin(prompts, eq(matchPairs.promptId, prompts.id))
      .where(eq(matchPairs.id, pairId))
      .limit(1);

    const pairRow = pairRows[0];
    if (!pairRow) {
      return reply.code(404).send({ error: 'Match pair not found' });
    }

    const allowedTicketStatuses = includeUnapproved
      ? (['submitted', 'in_review', 'approved', 'rejected'] as const)
      : (['approved'] as const);

    const [artifactRows, rawAnnotationRows] = await Promise.all([
      db
        .select({
          artifact: artifacts,
          model: {
            id: models.id,
            name: models.name,
            alias: models.alias,
            provider: models.provider,
            version: models.version,
          },
        })
        .from(artifacts)
        .innerJoin(models, eq(artifacts.modelId, models.id))
        .where(inArray(artifacts.id, [pairRow.pair.artifactAId, pairRow.pair.artifactBId])),
      db
        .select({
          annotation: annotations,
          ticket: {
            id: tickets.id,
            sequenceNumber: tickets.sequenceNumber,
            status: tickets.status,
            revision: tickets.revision,
          },
          ticketItem: {
            displayOrder: ticketItems.displayOrder,
            isConsistencyCheck: ticketItems.isConsistencyCheck,
          },
          annotator: {
            id: users.id,
            name: users.name,
            email: users.email,
          },
        })
        .from(annotations)
        .innerJoin(tickets, eq(annotations.ticketId, tickets.id))
        .innerJoin(ticketItems, eq(annotations.ticketItemId, ticketItems.id))
        .innerJoin(users, eq(annotations.annotatorId, users.id))
        .where(
          and(
            eq(annotations.matchPairId, pairId),
            eq(annotations.isDraft, false),
            inArray(tickets.status, [...allowedTicketStatuses]),
          ),
        ),
    ]);

    const artById = new Map(artifactRows.map((r) => [r.artifact.id, r]));
    const artA = artById.get(pairRow.pair.artifactAId);
    const artB = artById.get(pairRow.pair.artifactBId);
    if (!artA || !artB) {
      return reply.code(404).send({ error: 'Artifacts for match pair not found' });
    }

    const [previewA, previewB] = await Promise.all([
      signPreviewManifest(s3, artA.artifact.previewManifest),
      signPreviewManifest(s3, artB.artifact.previewManifest),
    ]);

    // Match loadComparisonRecords() revision selection so vote tallies match Contested Pairs 1:1
    const activeRevisionRows = rawAnnotationRows.filter(({ annotation, ticket }) => {
      const targetRev =
        ticket.status === 'rejected' ? Math.max(1, ticket.revision - 1) : ticket.revision;
      return annotation.revision === targetRev;
    });

    const summaryInputs = activeRevisionRows.map((r) => ({
      annotatorId: r.annotator.id,
      annotatorName: r.annotator.name,
      isConsistencyCheck: r.ticketItem.isConsistencyCheck,
      canonicalOverallChoice: r.annotation.canonicalOverallChoice,
      raw: r,
    }));

    const voteSummary = summarizePairAnnotations(summaryInputs);
    const sortedAnnotations = sortPairAnnotations(summaryInputs).map(({ raw: r }) => ({
      id: r.annotation.id,
      ticketId: r.ticket.id,
      ticketSequenceNumber: r.ticket.sequenceNumber,
      ticketStatus: r.ticket.status,
      revision: r.annotation.revision,
      annotator: r.annotator,
      displayOrder: r.ticketItem.displayOrder,
      isConsistencyCheck: r.ticketItem.isConsistencyCheck,
      rawOverallChoice: r.annotation.rawOverallChoice,
      canonicalOverallChoice: r.annotation.canonicalOverallChoice,
      canonicalDimensionScores: r.annotation.canonicalDimensionScores,
      note: r.annotation.note,
      timeSpentMs: r.annotation.timeSpentMs,
      submittedAt: r.annotation.submittedAt ? r.annotation.submittedAt.toISOString() : null,
    }));

    return reply.send({
      matchPairId: pairRow.pair.id,
      match: pairRow.match,
      task: pairRow.task,
      prompt: pairRow.prompt,
      rubric: pairRow.rubric,
      artifactA: {
        id: artA.artifact.id,
        trial: artA.artifact.trial,
        model: artA.model,
        preview: previewA,
      },
      artifactB: {
        id: artB.artifact.id,
        trial: artB.artifact.trial,
        model: artB.model,
        preview: previewB,
      },
      voteSummary,
      annotations: sortedAnnotations,
    });
  });
}

import { AnalyticsFilterQuerySchema, DEFAULT_SLIDES_RUBRIC_DIMENSIONS } from '@dring/shared';
import { desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { DbClient } from '../db/index.js';
import { matches, ticketReviews, tickets, users } from '../db/schema.js';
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
} from '../services/analytics.js';
import { loadComparisonRecords } from './benchmark.js';

export function registerAdminAnalyticsRoutes(app: FastifyInstance, db: DbClient): void {
  app.get('/api/admin/analytics', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['admin']);
    if (!caller) return;

    const parsed = AnalyticsFilterQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid analytics filters' });
    }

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
      allTickets.filter((t) => t.status !== 'aborted').map((t) => t.id),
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
}

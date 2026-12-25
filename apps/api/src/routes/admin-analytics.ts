import { AnalyticsFilterQuerySchema, DEFAULT_SLIDES_RUBRIC_DIMENSIONS } from '@dring/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { DbClient } from '../db/index.js';
import { ticketReviews, tickets, users } from '../db/schema.js';
import { requireAnyRole } from '../plugins/auth.js';
import {
  computeInterAnnotatorAgreement,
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

    const records = await loadComparisonRecords(db, {
      domain: parsed.data.domain,
      matchId: parsed.data.matchId,
      includeUnapproved: parsed.data.includeUnapproved,
      from: parsed.data.from,
      to: parsed.data.to,
    });

    const dimensions = DEFAULT_SLIDES_RUBRIC_DIMENSIONS.map((d) => d.key);
    const agreement = computeInterAnnotatorAgreement(records, dimensions);
    const swapConsistency = computeSwapConsistency(records);
    const positionBias = computePositionBias(records);

    // Review health metrics
    const allTickets = parsed.data.matchId
      ? await db.select().from(tickets).where(eq(tickets.matchId, parsed.data.matchId))
      : await db.select().from(tickets);

    const allReviews = await db
      .select({
        review: ticketReviews,
        reviewerName: users.name,
      })
      .from(ticketReviews)
      .innerJoin(users, eq(ticketReviews.reviewerId, users.id));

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

    const durationsSec = records
      .map((r) => Math.round(r.timeSpentMs / 1000))
      .filter((s) => s > 0 && s < 3600);

    // Build duration histogram buckets in seconds for Mono Editorial rung-histogram
    const durationBins = [
      { label: '0-10s', min: 0, max: 10 },
      { label: '10-20s', min: 10, max: 20 },
      { label: '20-30s', min: 20, max: 30 },
      { label: '30-45s', min: 30, max: 45 },
      { label: '45-60s', min: 45, max: 60 },
      { label: '60s+', min: 60, max: Infinity },
    ].map((bin) => ({
      label: bin.label,
      count: durationsSec.filter((s) => s >= bin.min && s < bin.max).length,
    }));

    const sortedSec = [...durationsSec].sort((a, b) => a - b);
    const medianDurationSec =
      sortedSec.length > 0 ? sortedSec[Math.floor(sortedSec.length / 2)]! : 0;

    return reply.send({
      overview: {
        totalAnnotations: records.length,
        totalTickets: allTickets.length,
        ticketStatusCounts: statusCounts,
        approvedReviews: approvedCount,
        rejectedReviews: rejectedCount,
        approvalRate:
          approvedCount + rejectedCount > 0
            ? Math.round((approvedCount / (approvedCount + rejectedCount)) * 1000) / 10
            : null,
        medianDurationSec,
      },
      agreement,
      swapConsistency,
      positionBias,
      durationBins,
    });
  });
}

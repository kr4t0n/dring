import { SubmitReviewRequestSchema } from '@dring/shared';
import { and, desc, eq, inArray, isNull, ne, or } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { DbClient } from '../db/index.js';
import {
  annotations,
  matches,
  ticketItems,
  ticketReviews,
  tickets,
  users,
} from '../db/schema.js';
import { requireAnyRole, type AuthUser } from '../plugins/auth.js';
import type { S3Service } from '../services/s3.js';
import { buildBlindTicketWorkspace } from './tickets.js';

export type ReviewAccessResult =
  | { allowed: true }
  | { allowed: false; reason: 'self_review' | 'assigned_to_other' | 'not_managed' };

export function evaluateReviewerTicketAccess(
  caller: { id: string; roles: readonly AuthUser['roles'][number][]; isServiceToken?: boolean },
  ticket: { annotatorId: string | null; reviewerId: string | null },
  mode: 'inspect' | 'submit',
  options?: { isManagedAnnotator?: boolean },
): ReviewAccessResult {
  const isAdmin = caller.roles.includes('admin');
  const isSelfAnnotation = !caller.isServiceToken && ticket.annotatorId === caller.id;

  if (isSelfAnnotation && (mode === 'submit' || !isAdmin)) {
    return { allowed: false, reason: 'self_review' };
  }

  if (isAdmin) {
    return { allowed: true };
  }

  if (caller.roles.includes('manager') && options?.isManagedAnnotator) {
    return { allowed: true };
  }

  if (caller.roles.includes('reviewer')) {
    if (ticket.reviewerId !== null && ticket.reviewerId !== caller.id) {
      return { allowed: false, reason: 'assigned_to_other' };
    }
    return { allowed: true };
  }

  return { allowed: false, reason: 'not_managed' };
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid]!;
  }
  return Math.round(((sorted[mid - 1]! + sorted[mid]!) / 2) * 10) / 10;
}

export function registerReviewRoutes(
  app: FastifyInstance,
  db: DbClient,
  s3: S3Service,
): void {
  app.get('/api/tickets/review', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['reviewer', 'admin']);
    if (!caller) return;

    const rows = await db
      .select({
        ticket: tickets,
        match: matches,
        annotator: {
          id: users.id,
          name: users.name,
          email: users.email,
          background: users.background,
        },
      })
      .from(tickets)
      .innerJoin(matches, eq(tickets.matchId, matches.id))
      .leftJoin(users, eq(tickets.annotatorId, users.id))
      .where(
        caller.isServiceToken
          ? inArray(tickets.status, ['submitted', 'in_review', 'approved', 'rejected', 'aborted'])
          : caller.roles.includes('admin')
            ? and(
                inArray(tickets.status, [
                  'submitted',
                  'in_review',
                  'approved',
                  'rejected',
                  'aborted',
                ]),
                or(isNull(tickets.annotatorId), ne(tickets.annotatorId, caller.id)),
              )
            : and(
                inArray(tickets.status, [
                  'submitted',
                  'in_review',
                  'approved',
                  'rejected',
                  'aborted',
                ]),
                or(isNull(tickets.annotatorId), ne(tickets.annotatorId, caller.id)),
                or(isNull(tickets.reviewerId), eq(tickets.reviewerId, caller.id)),
              ),
      )
      .orderBy(desc(tickets.submittedAt));

    const ticketIds = rows.map((r) => r.ticket.id);
    const [itemsRaw, annsRaw] =
      ticketIds.length > 0
        ? await Promise.all([
            db
              .select({ ticketId: ticketItems.ticketId })
              .from(ticketItems)
              .where(inArray(ticketItems.ticketId, ticketIds)),
            db
              .select({
                ticketId: annotations.ticketId,
                revision: annotations.revision,
                rawOverallChoice: annotations.rawOverallChoice,
                timeSpentMs: annotations.timeSpentMs,
              })
              .from(annotations)
              .where(inArray(annotations.ticketId, ticketIds)),
          ])
        : [[], []];

    const itemCountByTicket = new Map<string, number>();
    for (const row of itemsRaw) {
      itemCountByTicket.set(row.ticketId, (itemCountByTicket.get(row.ticketId) ?? 0) + 1);
    }

    const annsByTicketRev = new Map<string, typeof annsRaw>();
    for (const ann of annsRaw) {
      const k = `${ann.ticketId}::${ann.revision}`;
      const list = annsByTicketRev.get(k) ?? [];
      list.push(ann);
      annsByTicketRev.set(k, list);
    }

    return reply.send({
      tickets: rows.map(({ ticket, match, annotator }) => {
        const revForStats = ticket.status === 'rejected' ? Math.max(1, ticket.revision - 1) : ticket.revision;
        const anns = annsByTicketRev.get(`${ticket.id}::${revForStats}`) ?? [];
        const leftCount = anns.filter((a) => a.rawOverallChoice === 'left').length;
        const rightCount = anns.filter((a) => a.rawOverallChoice === 'right').length;
        const medianMs = median(anns.map((a) => a.timeSpentMs));

        return {
          id: ticket.id,
          matchId: ticket.matchId,
          matchName: match.name,
          sequenceNumber: ticket.sequenceNumber,
          status: ticket.status,
          revision: ticket.revision,
          annotator,
          totalItems: itemCountByTicket.get(ticket.id) ?? 0,
          medianTimeMs: medianMs,
          leftRightRatio: {
            left: leftCount,
            right: rightCount,
            other: anns.length - leftCount - rightCount,
          },
          submittedAt: ticket.submittedAt,
          reviewedAt: ticket.reviewedAt,
        };
      }),
    });
  });

  app.get<{ Params: { id: string } }>('/api/reviews/tickets/:id', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['reviewer', 'manager', 'admin']);
    if (!caller) return;

    const workspace = await buildBlindTicketWorkspace(db, s3, request.params.id);
    if (!workspace) {
      return reply.code(404).send({ error: 'Ticket not found' });
    }

    const [annotator] = workspace.ticket.annotatorId
      ? await db
          .select({
            id: users.id,
            name: users.name,
            email: users.email,
            background: users.background,
            managerId: users.managerId,
          })
          .from(users)
          .where(eq(users.id, workspace.ticket.annotatorId))
          .limit(1)
      : [];

    const isManagedAnnotator = Boolean(
      !caller.isServiceToken && annotator?.managerId && annotator.managerId === caller.id,
    );

    const inspectAccess = evaluateReviewerTicketAccess(caller, workspace.ticket, 'inspect', {
      isManagedAnnotator,
    });
    if (!inspectAccess.allowed) {
      return reply.code(403).send({
        error:
          inspectAccess.reason === 'self_review'
            ? 'Conflict of interest: you cannot review your own ticket'
            : inspectAccess.reason === 'not_managed'
              ? 'You can only inspect tickets belonging to annotators you manage.'
              : 'This ticket is assigned to another reviewer.',
      });
    }

    const submitAccess = evaluateReviewerTicketAccess(caller, workspace.ticket, 'submit', {
      isManagedAnnotator,
    });
    const canSubmitReview =
      !caller.isServiceToken &&
      ['submitted', 'in_review'].includes(workspace.ticket.status) &&
      submitAccess.allowed;

    const reviewsHistory = await db
      .select({
        id: ticketReviews.id,
        revision: ticketReviews.revision,
        decision: ticketReviews.decision,
        summaryComment: ticketReviews.summaryComment,
        itemFeedback: ticketReviews.itemFeedback,
        createdAt: ticketReviews.createdAt,
        reviewerName: users.name,
      })
      .from(ticketReviews)
      .innerJoin(users, eq(ticketReviews.reviewerId, users.id))
      .where(eq(ticketReviews.ticketId, workspace.ticket.id))
      .orderBy(desc(ticketReviews.revision));

    const times = workspace.items
      .map((i) => i.annotation?.timeSpentMs ?? 0)
      .filter((t) => t > 0);
    const leftCount = workspace.items.filter((i) => i.annotation?.rawOverallChoice === 'left').length;
    const rightCount = workspace.items.filter((i) => i.annotation?.rawOverallChoice === 'right').length;

    return reply.send({
      ...workspace,
      annotator: annotator
        ? {
            id: annotator.id,
            name: annotator.name,
            email: annotator.email,
            background: annotator.background,
          }
        : null,
      canSubmitReview,
      reviewStats: {
        medianTimeMs: median(times),
        leftCount,
        rightCount,
        tieOrBothBadCount: workspace.items.length - leftCount - rightCount,
      },
      reviewsHistory,
    });
  });

  app.post<{ Params: { id: string } }>('/api/reviews/tickets/:id', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['reviewer', 'manager', 'admin']);
    if (!caller) return;
    if (caller.isServiceToken) {
      return reply
        .code(403)
        .send({ error: 'Service API tokens cannot submit human reviews' });
    }

    const parsed = SubmitReviewRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: 'Invalid review payload', details: parsed.error.flatten() });
    }

    const [ticket] = await db
      .select()
      .from(tickets)
      .where(eq(tickets.id, request.params.id))
      .limit(1);
    if (!ticket) {
      return reply.code(404).send({ error: 'Ticket not found' });
    }

    const [annotator] = ticket.annotatorId
      ? await db
          .select({ managerId: users.managerId })
          .from(users)
          .where(eq(users.id, ticket.annotatorId))
          .limit(1)
      : [];
    const isManagedAnnotator = Boolean(annotator?.managerId && annotator.managerId === caller.id);

    const submitAccess = evaluateReviewerTicketAccess(caller, ticket, 'submit', {
      isManagedAnnotator,
    });
    if (!submitAccess.allowed) {
      return reply.code(403).send({
        error:
          submitAccess.reason === 'self_review'
            ? 'Conflict of interest: a reviewer cannot review their own annotations.'
            : submitAccess.reason === 'not_managed'
              ? 'You can only review tickets belonging to annotators you manage.'
              : 'This ticket is assigned to another reviewer.',
      });
    }
    if (!['submitted', 'in_review'].includes(ticket.status)) {
      return reply.code(409).send({
        error: `Ticket in status "${ticket.status}" is not awaiting review`,
      });
    }

    const now = new Date();
    const result = await db.transaction(async (tx) => {
      const [review] = await tx
        .insert(ticketReviews)
        .values({
          ticketId: ticket.id,
          revision: ticket.revision,
          reviewerId: caller.id,
          decision: parsed.data.decision,
          summaryComment: parsed.data.summaryComment.trim(),
          itemFeedback: parsed.data.itemFeedback,
        })
        .returning();

      if (parsed.data.decision === 'approved' || parsed.data.decision === 'aborted') {
        const [updatedTicket] = await tx
          .update(tickets)
          .set({
            status: parsed.data.decision,
            reviewerId: caller.id,
            reviewedAt: now,
          })
          .where(eq(tickets.id, ticket.id))
          .returning();

        return { ticket: updatedTicket, review };
      }

      // Rejected (no override): increment revision and carry forward previous answers as editable drafts
      const nextRevision = ticket.revision + 1;
      const previousAnnotations = await tx
        .select()
        .from(annotations)
        .where(and(eq(annotations.ticketId, ticket.id), eq(annotations.revision, ticket.revision)));

      if (previousAnnotations.length > 0) {
        await tx.insert(annotations).values(
          previousAnnotations.map((prev) => ({
            ticketItemId: prev.ticketItemId,
            ticketId: prev.ticketId,
            matchId: prev.matchId,
            matchPairId: prev.matchPairId,
            annotatorId: prev.annotatorId,
            revision: nextRevision,
            rawOverallChoice: prev.rawOverallChoice,
            canonicalOverallChoice: prev.canonicalOverallChoice,
            rawDimensionScores: prev.rawDimensionScores,
            canonicalDimensionScores: prev.canonicalDimensionScores,
            note: prev.note,
            timeSpentMs: prev.timeSpentMs,
            isDraft: true,
            updatedAt: now,
            submittedAt: null,
          })),
        );
      }

      const [updatedTicket] = await tx
        .update(tickets)
        .set({
          status: 'rejected',
          reviewerId: caller.id,
          revision: nextRevision,
          reviewedAt: now,
        })
        .where(eq(tickets.id, ticket.id))
        .returning();

      return { ticket: updatedTicket, review };
    });

    return reply.code(201).send(result);
  });
}

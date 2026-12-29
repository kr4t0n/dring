import {
  SaveAnnotationRequestSchema,
  mapRawToCanonicalChoice,
  mapRawToCanonicalDimensions,
} from '@dring/shared';
import { and, asc, desc, eq, gt, inArray, isNull, lte, or } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { DbClient } from '../db/index.js';
import {
  annotations,
  artifacts,
  matches,
  matchPairs,
  prompts,
  rubricTemplates,
  tasks,
  ticketItems,
  ticketReviews,
  tickets,
} from '../db/schema.js';
import { requireAnyRole } from '../plugins/auth.js';
import { isUserManagedBy } from '../services/manager-access.js';
import {
  canAnnotatorViewMatch,
  evaluateAnnotatorTicketAction,
  reconcileMatchById,
  reconcileMatchLifecycles,
} from '../services/match-lifecycle.js';
import type { S3Service } from '../services/s3.js';
import { signPreviewManifest } from './artifacts.js';
import { checkAnnotatorOverlapConflict } from './matches.js';

export async function buildBlindTicketWorkspace(
  db: DbClient,
  s3: S3Service,
  ticketId: string,
) {
  const [ticket] = await db.select().from(tickets).where(eq(tickets.id, ticketId)).limit(1);
  if (!ticket) {
    return null;
  }

  const [match] = await db.select().from(matches).where(eq(matches.id, ticket.matchId)).limit(1);
  if (!match) {
    return null;
  }

  const [rubric] = await db
    .select()
    .from(rubricTemplates)
    .where(eq(rubricTemplates.id, match.rubricTemplateId))
    .limit(1);
  if (!rubric) {
    return null;
  }

  const items = await db
    .select({
      ticketItem: ticketItems,
      matchPair: matchPairs,
      task: tasks,
      prompt: prompts,
    })
    .from(ticketItems)
    .innerJoin(matchPairs, eq(ticketItems.matchPairId, matchPairs.id))
    .innerJoin(tasks, eq(matchPairs.taskId, tasks.id))
    .innerJoin(prompts, eq(matchPairs.promptId, prompts.id))
    .where(eq(ticketItems.ticketId, ticket.id))
    .orderBy(asc(ticketItems.itemOrder));

  const artifactIds = [
    ...new Set(items.flatMap((row) => [row.matchPair.artifactAId, row.matchPair.artifactBId])),
  ];

  const artifactRows =
    artifactIds.length > 0
      ? await db
          .select({
            id: artifacts.id,
            category: artifacts.category,
            domain: artifacts.domain,
            previewManifest: artifacts.previewManifest,
          })
          .from(artifacts)
          .where(inArray(artifacts.id, artifactIds))
      : [];

  // Pre-sign each unique artifact preview once per workspace load
  const signedPreviewByArtifact = new Map<
    string,
    { category: string; domain: string; preview: Awaited<ReturnType<typeof signPreviewManifest>> }
  >();
  await Promise.all(
    artifactRows.map(async (art) => {
      signedPreviewByArtifact.set(art.id, {
        category: art.category,
        domain: art.domain,
        preview: await signPreviewManifest(s3, art.previewManifest),
      });
    }),
  );

  // Current revision annotations for this ticket
  const currentAnnotations = await db
    .select()
    .from(annotations)
    .where(and(eq(annotations.ticketId, ticket.id), eq(annotations.revision, ticket.revision)));
  const annotationByItemId = new Map(currentAnnotations.map((a) => [a.ticketItemId, a]));

  // Latest review (important when ticket was rejected and returned to annotator)
  const [latestReview] = await db
    .select()
    .from(ticketReviews)
    .where(eq(ticketReviews.ticketId, ticket.id))
    .orderBy(desc(ticketReviews.revision))
    .limit(1);

  // STRICT BLIND DTO: Never expose modelId, modelName, trial, artifactAId/BId, or displayOrder!
  const blindItems = items.map(({ ticketItem, matchPair, task, prompt }) => {
    const leftId =
      ticketItem.displayOrder === 'AB' ? matchPair.artifactAId : matchPair.artifactBId;
    const rightId =
      ticketItem.displayOrder === 'AB' ? matchPair.artifactBId : matchPair.artifactAId;

    const leftArt = signedPreviewByArtifact.get(leftId);
    const rightArt = signedPreviewByArtifact.get(rightId);
    const saved = annotationByItemId.get(ticketItem.id);

    return {
      ticketItemId: ticketItem.id,
      itemOrder: ticketItem.itemOrder,
      task: {
        title: task.title,
        domain: task.domain,
        category: task.category,
      },
      promptText: prompt.promptText,
      leftArtifact: leftArt
        ? {
            label: 'Side Left',
            category: leftArt.category,
            domain: leftArt.domain,
            preview: leftArt.preview,
          }
        : null,
      rightArtifact: rightArt
        ? {
            label: 'Side Right',
            category: rightArt.category,
            domain: rightArt.domain,
            preview: rightArt.preview,
          }
        : null,
      annotation: saved
        ? {
            rawOverallChoice: saved.rawOverallChoice,
            rawDimensionScores: saved.rawDimensionScores,
            note: saved.note,
            timeSpentMs: saved.timeSpentMs,
            isDraft: saved.isDraft,
            updatedAt: saved.updatedAt,
          }
        : null,
      reviewFeedback: latestReview?.itemFeedback[ticketItem.id] ?? null,
    };
  });

  return {
    ticket: {
      id: ticket.id,
      matchId: ticket.matchId,
      matchName: match.name,
      matchStatus: match.status,
      matchStartsAt: match.startsAt,
      matchEndsAt: match.endsAt,
      sequenceNumber: ticket.sequenceNumber,
      status: ticket.status,
      revision: ticket.revision,
      annotatorId: ticket.annotatorId,
      reviewerId: ticket.reviewerId,
      submittedAt: ticket.submittedAt,
      reviewedAt: ticket.reviewedAt,
      droppedAt: ticket.droppedAt,
    },
    rubric: {
      id: rubric.id,
      name: rubric.name,
      version: rubric.version,
      requireNote: rubric.requireNote,
      dimensions: rubric.dimensions,
    },
    latestReview: latestReview
      ? {
          revision: latestReview.revision,
          decision: latestReview.decision,
          summaryComment: latestReview.summaryComment,
          itemFeedback: latestReview.itemFeedback,
          createdAt: latestReview.createdAt,
        }
      : null,
    items: blindItems,
  };
}

export function registerTicketRoutes(
  app: FastifyInstance,
  db: DbClient,
  s3: S3Service,
): void {
  // Annotator ticket queue: assigned to me + open claimable tickets from live matches,
  // plus own already-submitted/rejected/closed tickets from completed matches.
  // Scheduled, draft, and future-start matches are strictly hidden from annotators.
  app.get('/api/tickets/annotate', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['annotator', 'admin']);
    if (!caller) return;

    const now = new Date();
    await reconcileMatchLifecycles(db, now);

    const liveActiveMatch = and(
      eq(matches.status, 'active'),
      or(isNull(matches.startsAt), lte(matches.startsAt, now)),
      or(isNull(matches.endsAt), gt(matches.endsAt, now)),
    );

    const completedHistoryMatch = and(
      eq(matches.status, 'completed'),
      or(isNull(matches.startsAt), lte(matches.startsAt, now)),
    );

    const queueCondition = caller.isServiceToken
      ? and(liveActiveMatch, isNull(tickets.annotatorId), eq(tickets.status, 'open'))
      : or(
          and(
            liveActiveMatch,
            or(
              eq(tickets.annotatorId, caller.id),
              and(isNull(tickets.annotatorId), eq(tickets.status, 'open')),
            ),
          ),
          and(
            completedHistoryMatch,
            eq(tickets.annotatorId, caller.id),
            inArray(tickets.status, [
              'rejected',
              'submitted',
              'in_review',
              'approved',
              'aborted',
              'dropped',
            ]),
          ),
        );

    const rows = await db
      .select({
        ticket: tickets,
        match: matches,
      })
      .from(tickets)
      .innerJoin(matches, eq(tickets.matchId, matches.id))
      .where(queueCondition)
      .orderBy(desc(tickets.createdAt), asc(tickets.sequenceNumber));

    const ticketIds = rows.map((r) => r.ticket.id);

    const [itemCountsRaw, annCountsRaw, reviewsRaw] =
      ticketIds.length > 0
        ? await Promise.all([
            db
              .select({ ticketId: ticketItems.ticketId })
              .from(ticketItems)
              .where(inArray(ticketItems.ticketId, ticketIds)),
            db
              .select({ ticketId: annotations.ticketId, revision: annotations.revision })
              .from(annotations)
              .where(inArray(annotations.ticketId, ticketIds)),
            db
              .select()
              .from(ticketReviews)
              .where(inArray(ticketReviews.ticketId, ticketIds))
              .orderBy(desc(ticketReviews.revision)),
          ])
        : [[], [], []];

    const totalByTicket = new Map<string, number>();
    for (const row of itemCountsRaw) {
      totalByTicket.set(row.ticketId, (totalByTicket.get(row.ticketId) ?? 0) + 1);
    }

    const completedByTicketRev = new Map<string, number>();
    for (const row of annCountsRaw) {
      const k = `${row.ticketId}::${row.revision}`;
      completedByTicketRev.set(k, (completedByTicketRev.get(k) ?? 0) + 1);
    }

    const latestReviewByTicket = new Map<string, (typeof reviewsRaw)[number]>();
    for (const rev of reviewsRaw) {
      if (!latestReviewByTicket.has(rev.ticketId)) {
        latestReviewByTicket.set(rev.ticketId, rev);
      }
    }

    return reply.send({
      tickets: rows.map(({ ticket, match }) => {
        const latestReview = latestReviewByTicket.get(ticket.id);
        return {
          id: ticket.id,
          matchId: ticket.matchId,
          matchName: match.name,
          matchStatus: match.status,
          startsAt: match.startsAt,
          endsAt: match.endsAt,
          category: match.category,
          sequenceNumber: ticket.sequenceNumber,
          status: ticket.status,
          revision: ticket.revision,
          isMine: ticket.annotatorId === caller.id,
          totalItems: totalByTicket.get(ticket.id) ?? 0,
          completedItems: completedByTicketRev.get(`${ticket.id}::${ticket.revision}`) ?? 0,
          latestReviewSummary: latestReview
            ? {
                decision: latestReview.decision,
                summaryComment: latestReview.summaryComment,
                flaggedCount: Object.values(latestReview.itemFeedback).filter((f) => f.flagged)
                  .length,
              }
            : null,
          assignedAt: ticket.assignedAt,
          submittedAt: ticket.submittedAt,
          droppedAt: ticket.droppedAt,
        };
      }),
    });
  });

  app.post<{ Params: { id: string } }>('/api/tickets/:id/claim', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['annotator', 'admin']);
    if (!caller) return;
    if (caller.isServiceToken) {
      return reply
        .code(403)
        .send({ error: 'Service API tokens cannot perform human annotation actions' });
    }

    const [initialTicket] = await db
      .select({ id: tickets.id, matchId: tickets.matchId })
      .from(tickets)
      .where(eq(tickets.id, request.params.id))
      .limit(1);
    if (!initialTicket) {
      return reply.code(404).send({ error: 'Ticket not found' });
    }

    const now = new Date();
    await reconcileMatchById(db, initialTicket.matchId, now);

    const [ticketRow] = await db
      .select({ ticket: tickets, match: matches })
      .from(tickets)
      .innerJoin(matches, eq(tickets.matchId, matches.id))
      .where(eq(tickets.id, initialTicket.id))
      .limit(1);
    if (!ticketRow) {
      return reply.code(404).send({ error: 'Ticket not found' });
    }
    const { ticket, match } = ticketRow;

    const actionCheck = evaluateAnnotatorTicketAction({
      matchStatus: match.status,
      startsAt: match.startsAt,
      endsAt: match.endsAt,
      ticketStatus: ticket.status,
      action: 'claim',
      now,
    });
    if (!actionCheck.allowed) {
      return reply.code(409).send({ error: actionCheck.message });
    }
    if (ticket.annotatorId !== null) {
      return reply.code(409).send({ error: 'Ticket is no longer open for claiming' });
    }

    const hasConflict = await checkAnnotatorOverlapConflict(
      db,
      ticket.matchId,
      ticket.id,
      caller.id,
    );
    if (hasConflict) {
      return reply.code(409).send({
        error:
          'You already hold another ticket in this match containing overlapping pairs. Please choose a different ticket.',
      });
    }

    const [updated] = await db
      .update(tickets)
      .set({
        annotatorId: caller.id,
        status: 'assigned',
        assignedAt: new Date(),
      })
      .where(and(eq(tickets.id, ticket.id), isNull(tickets.annotatorId)))
      .returning();

    if (!updated) {
      return reply.code(409).send({ error: 'Ticket was already claimed by another annotator' });
    }

    return reply.send({ ticket: updated });
  });

  app.get<{ Params: { id: string } }>('/api/tickets/:id/workspace', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['annotator', 'reviewer', 'manager', 'admin']);
    if (!caller) return;

    const [ticketMeta] = await db
      .select({ matchId: tickets.matchId })
      .from(tickets)
      .where(eq(tickets.id, request.params.id))
      .limit(1);
    if (!ticketMeta) {
      return reply.code(404).send({ error: 'Ticket not found' });
    }

    const now = new Date();
    await reconcileMatchById(db, ticketMeta.matchId, now);

    const workspace = await buildBlindTicketWorkspace(db, s3, request.params.id);
    if (!workspace) {
      return reply.code(404).send({ error: 'Ticket not found' });
    }

    const isAdmin = caller.roles.includes('admin');
    const isAssignedAnnotator = workspace.ticket.annotatorId === caller.id;
    const isEligibleReviewer =
      caller.roles.includes('reviewer') &&
      workspace.ticket.annotatorId !== caller.id &&
      (workspace.ticket.reviewerId === null || workspace.ticket.reviewerId === caller.id);

    let isManagedAnnotator = false;
    if (caller.roles.includes('manager') && workspace.ticket.annotatorId && !caller.isServiceToken) {
      isManagedAnnotator = await isUserManagedBy(db, workspace.ticket.annotatorId, caller.id);
    }

    if (!isAdmin && !isAssignedAnnotator && !isEligibleReviewer && !isManagedAnnotator) {
      return reply.code(403).send({ error: 'You do not have access to this ticket workspace' });
    }

    if (
      !isAdmin &&
      !isEligibleReviewer &&
      !isManagedAnnotator &&
      !canAnnotatorViewMatch(
        { status: workspace.ticket.matchStatus, startsAt: workspace.ticket.matchStartsAt },
        now,
      )
    ) {
      return reply.code(403).send({ error: 'This match is not yet available for annotation.' });
    }

    return reply.send(workspace);
  });

  app.put<{ Params: { ticketId: string; itemId: string } }>(
    '/api/tickets/:ticketId/items/:itemId/annotation',
    async (request, reply) => {
      const caller = requireAnyRole(request, reply, ['annotator', 'admin']);
      if (!caller) return;
      if (caller.isServiceToken) {
        return reply
          .code(403)
          .send({ error: 'Service API tokens cannot perform human annotation actions' });
      }

      const parsed = SaveAnnotationRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Invalid annotation payload', details: parsed.error.flatten() });
      }

      const [initialTicket] = await db
        .select({ id: tickets.id, matchId: tickets.matchId })
        .from(tickets)
        .where(eq(tickets.id, request.params.ticketId))
        .limit(1);
      if (!initialTicket) {
        return reply.code(404).send({ error: 'Ticket not found' });
      }

      const now = new Date();
      await reconcileMatchById(db, initialTicket.matchId, now);

      const [ticketRow] = await db
        .select({ ticket: tickets, match: matches })
        .from(tickets)
        .innerJoin(matches, eq(tickets.matchId, matches.id))
        .where(eq(tickets.id, initialTicket.id))
        .limit(1);
      if (!ticketRow) {
        return reply.code(404).send({ error: 'Ticket not found' });
      }
      const { ticket, match } = ticketRow;

      if (ticket.annotatorId !== caller.id) {
        return reply.code(403).send({ error: 'Only the assigned annotator can label this ticket' });
      }

      const actionCheck = evaluateAnnotatorTicketAction({
        matchStatus: match.status,
        startsAt: match.startsAt,
        endsAt: match.endsAt,
        ticketStatus: ticket.status,
        action: 'edit',
        now,
      });
      if (!actionCheck.allowed) {
        return reply.code(409).send({ error: actionCheck.message });
      }

      const [item] = await db
        .select()
        .from(ticketItems)
        .where(
          and(
            eq(ticketItems.id, request.params.itemId),
            eq(ticketItems.ticketId, ticket.id),
          ),
        )
        .limit(1);
      if (!item) {
        return reply.code(404).send({ error: 'Ticket item not found' });
      }

      const canonicalOverallChoice = mapRawToCanonicalChoice(
        parsed.data.rawOverallChoice,
        item.displayOrder,
      );
      const canonicalDimensionScores = mapRawToCanonicalDimensions(
        parsed.data.rawDimensionScores,
        item.displayOrder,
      );

      const saved = await db.transaction(async (tx) => {
        const [annotation] = await tx
          .insert(annotations)
          .values({
            ticketItemId: item.id,
            ticketId: ticket.id,
            matchId: ticket.matchId,
            matchPairId: item.matchPairId,
            annotatorId: caller.id,
            revision: ticket.revision,
            rawOverallChoice: parsed.data.rawOverallChoice,
            canonicalOverallChoice,
            rawDimensionScores: parsed.data.rawDimensionScores,
            canonicalDimensionScores,
            note: parsed.data.note,
            timeSpentMs: parsed.data.timeSpentMs,
            isDraft: parsed.data.isDraft,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: [annotations.ticketItemId, annotations.revision],
            set: {
              rawOverallChoice: parsed.data.rawOverallChoice,
              canonicalOverallChoice,
              rawDimensionScores: parsed.data.rawDimensionScores,
              canonicalDimensionScores,
              note: parsed.data.note,
              timeSpentMs: parsed.data.timeSpentMs,
              isDraft: parsed.data.isDraft,
              updatedAt: new Date(),
            },
          })
          .returning();

        if (ticket.status === 'assigned') {
          await tx
            .update(tickets)
            .set({ status: 'in_progress' })
            .where(eq(tickets.id, ticket.id));
        }

        return annotation;
      });

      // Return blind confirmation without revealing canonical A/B orientation to annotator
      return reply.send({
        annotation: saved
          ? {
              ticketItemId: saved.ticketItemId,
              rawOverallChoice: saved.rawOverallChoice,
              rawDimensionScores: saved.rawDimensionScores,
              note: saved.note,
              timeSpentMs: saved.timeSpentMs,
              isDraft: saved.isDraft,
              updatedAt: saved.updatedAt,
            }
          : null,
      });
    },
  );

  app.post<{ Params: { id: string } }>('/api/tickets/:id/submit', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['annotator', 'admin']);
    if (!caller) return;
    if (caller.isServiceToken) {
      return reply
        .code(403)
        .send({ error: 'Service API tokens cannot perform human annotation actions' });
    }

    const [initialTicket] = await db
      .select({ id: tickets.id, matchId: tickets.matchId })
      .from(tickets)
      .where(eq(tickets.id, request.params.id))
      .limit(1);
    if (!initialTicket) {
      return reply.code(404).send({ error: 'Ticket not found' });
    }

    const now = new Date();
    await reconcileMatchById(db, initialTicket.matchId, now);

    const [ticketRow] = await db
      .select({ ticket: tickets, match: matches })
      .from(tickets)
      .innerJoin(matches, eq(tickets.matchId, matches.id))
      .where(eq(tickets.id, initialTicket.id))
      .limit(1);
    if (!ticketRow) {
      return reply.code(404).send({ error: 'Ticket not found' });
    }
    const { ticket, match } = ticketRow;

    if (ticket.annotatorId !== caller.id) {
      return reply.code(403).send({ error: 'Only the assigned annotator can submit this ticket' });
    }

    const actionCheck = evaluateAnnotatorTicketAction({
      matchStatus: match.status,
      startsAt: match.startsAt,
      endsAt: match.endsAt,
      ticketStatus: ticket.status,
      action: 'submit',
      now,
    });
    if (!actionCheck.allowed) {
      return reply.code(409).send({ error: actionCheck.message });
    }

    const [rubric] = await db
      .select()
      .from(rubricTemplates)
      .where(eq(rubricTemplates.id, match.rubricTemplateId))
      .limit(1);

    const [items, savedAnnotations] = await Promise.all([
      db.select().from(ticketItems).where(eq(ticketItems.ticketId, ticket.id)),
      db
        .select()
        .from(annotations)
        .where(and(eq(annotations.ticketId, ticket.id), eq(annotations.revision, ticket.revision))),
    ]);

    const savedMap = new Map(savedAnnotations.map((a) => [a.ticketItemId, a]));
    const requiredDims = (rubric?.dimensions ?? []).filter((d) => d.required).map((d) => d.key);

    const missingItemOrders: number[] = [];
    for (const item of items) {
      const ann = savedMap.get(item.id);
      if (!ann) {
        missingItemOrders.push(item.itemOrder + 1);
        continue;
      }
      const missingDim = requiredDims.some((key) => ann.rawDimensionScores[key] === undefined);
      const missingNote = rubric?.requireNote && ann.note.trim().length === 0;
      if (missingDim || missingNote) {
        missingItemOrders.push(item.itemOrder + 1);
      }
    }

    if (missingItemOrders.length > 0) {
      return reply.code(400).send({
        error: `Complete all required rubric fields before submitting. Incomplete items: #${missingItemOrders.join(', #')}`,
      });
    }

    const submittedAt = new Date();
    const updated = await db.transaction(async (tx) => {
      await tx
        .update(annotations)
        .set({ isDraft: false, submittedAt, updatedAt: submittedAt })
        .where(and(eq(annotations.ticketId, ticket.id), eq(annotations.revision, ticket.revision)));

      const [t] = await tx
        .update(tickets)
        .set({ status: 'submitted', submittedAt })
        .where(eq(tickets.id, ticket.id))
        .returning();

      return t;
    });

    return reply.send({ ticket: updated });
  });
}

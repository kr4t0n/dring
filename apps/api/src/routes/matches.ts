import {
  AssignTicketRequestSchema,
  CreateMatchRequestSchema,
  MatchStatusSchema,
  UpdateMatchScheduleRequestSchema,
} from '@dring/shared';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { DbClient } from '../db/index.js';
import {
  artifacts,
  matches,
  matchPairs,
  rubricTemplates,
  tasks,
  ticketItems,
  tickets,
  users,
} from '../db/schema.js';
import { requireAnyRole } from '../plugins/auth.js';
import { ensureDefaultSlidesRubric } from '../services/ingest.js';
import {
  reconcileMatchById,
  reconcileMatchLifecycles,
  resolveInitialMatchStatus,
  resolveScheduleUpdate,
  validateMatchScheduleWindow,
} from '../services/match-lifecycle.js';
import {
  buildCanonicalMatchPairs,
  splitMatchPairsIntoTickets,
} from '../services/ticket-splitter.js';

export async function checkAnnotatorOverlapConflict(
  db: DbClient,
  matchId: string,
  targetTicketId: string,
  annotatorId: string,
): Promise<boolean> {
  const targetItems = await db
    .select({ matchPairId: ticketItems.matchPairId })
    .from(ticketItems)
    .where(and(eq(ticketItems.ticketId, targetTicketId), eq(ticketItems.isConsistencyCheck, false)));

  const targetPairs = new Set(targetItems.map((i) => i.matchPairId));
  if (targetPairs.size === 0) return false;

  const otherTickets = await db
    .select({ id: tickets.id })
    .from(tickets)
    .where(and(eq(tickets.matchId, matchId), eq(tickets.annotatorId, annotatorId)));

  const otherIds = otherTickets.map((t) => t.id).filter((id) => id !== targetTicketId);
  if (otherIds.length === 0) return false;

  const otherItems = await db
    .select({ matchPairId: ticketItems.matchPairId })
    .from(ticketItems)
    .where(
      and(inArray(ticketItems.ticketId, otherIds), eq(ticketItems.isConsistencyCheck, false)),
    );

  return otherItems.some((item) => targetPairs.has(item.matchPairId));
}

export function registerMatchRoutes(app: FastifyInstance, db: DbClient): void {
  app.post('/api/admin/matches/preview', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['admin']);
    if (!caller) return;

    const parsed = CreateMatchRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid match parameters', details: parsed.error.flatten() });
    }

    const input = parsed.data;
    const conditions = [eq(artifacts.category, input.category), eq(artifacts.status, 'ready')];
    if (input.datasets && input.datasets.length > 0) {
      conditions.push(inArray(artifacts.dataset, input.datasets));
    }
    if (input.domains && input.domains.length > 0) {
      conditions.push(inArray(artifacts.domain, input.domains));
    }
    if (input.modelIds && input.modelIds.length > 0) {
      conditions.push(inArray(artifacts.modelId, input.modelIds));
    }
    if (input.taskIds && input.taskIds.length > 0) {
      conditions.push(inArray(artifacts.taskId, input.taskIds));
    }

    const candidateRows = await db
      .select({
        id: artifacts.id,
        taskId: artifacts.taskId,
        promptId: artifacts.promptId,
        modelId: artifacts.modelId,
        trial: artifacts.trial,
        domain: artifacts.domain,
      })
      .from(artifacts)
      .where(and(...conditions));

    const pairs = buildCanonicalMatchPairs(candidateRows, {
      matchType: input.matchType,
      includeSameModelTrials: input.includeSameModelTrials,
      maxPairs: input.maxPairs,
    });

    if (pairs.length === 0) {
      return reply.send({
        candidateArtifactCount: candidateRows.length,
        pairCount: 0,
        summary: null,
      });
    }

    const fakeIds = pairs.map((_, i) => `preview-${i}`);
    const plan = splitMatchPairsIntoTickets(fakeIds, input.splitConfig);

    return reply.send({
      candidateArtifactCount: candidateRows.length,
      pairCount: pairs.length,
      summary: plan.summary,
    });
  });

  app.post('/api/admin/matches', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['admin']);
    if (!caller) return;

    const parsed = CreateMatchRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid match parameters', details: parsed.error.flatten() });
    }

    const input = parsed.data;
    const now = new Date();
    const startsAt = input.startsAt ? new Date(input.startsAt) : null;
    const endsAt = input.endsAt ? new Date(input.endsAt) : null;
    const scheduleValidation = validateMatchScheduleWindow({ startsAt, endsAt, now });
    if (!scheduleValidation.ok) {
      return reply.code(400).send({ error: scheduleValidation.error });
    }

    const rubricTemplateId =
      input.rubricTemplateId ?? (await ensureDefaultSlidesRubric(db));

    const [rubric] = await db
      .select()
      .from(rubricTemplates)
      .where(eq(rubricTemplates.id, rubricTemplateId))
      .limit(1);
    if (!rubric) {
      return reply.code(404).send({ error: 'Rubric template not found' });
    }

    const conditions = [eq(artifacts.category, input.category), eq(artifacts.status, 'ready')];
    if (input.datasets && input.datasets.length > 0) {
      conditions.push(inArray(artifacts.dataset, input.datasets));
    }
    if (input.domains && input.domains.length > 0) {
      conditions.push(inArray(artifacts.domain, input.domains));
    }
    if (input.modelIds && input.modelIds.length > 0) {
      conditions.push(inArray(artifacts.modelId, input.modelIds));
    }
    if (input.taskIds && input.taskIds.length > 0) {
      conditions.push(inArray(artifacts.taskId, input.taskIds));
    }

    const candidateRows = await db
      .select({
        id: artifacts.id,
        taskId: artifacts.taskId,
        promptId: artifacts.promptId,
        modelId: artifacts.modelId,
        trial: artifacts.trial,
        domain: artifacts.domain,
      })
      .from(artifacts)
      .where(and(...conditions));

    const canonicalPairs = buildCanonicalMatchPairs(candidateRows, {
      matchType: input.matchType,
      includeSameModelTrials: input.includeSameModelTrials,
      maxPairs: input.maxPairs,
    });

    if (canonicalPairs.length === 0) {
      return reply.code(400).send({
        error: 'No eligible A/B pairs found matching the selected filters.',
      });
    }

    const initialStatus = resolveInitialMatchStatus({
      generateTicketsNow: input.generateTicketsNow,
      startsAt,
      now,
    });

    const created = await db.transaction(async (tx) => {
      const [match] = await tx
        .insert(matches)
        .values({
          name: input.name.trim(),
          description: input.description.trim(),
          category: input.category,
          rubricTemplateId,
          matchType: input.matchType,
          splitConfig: input.splitConfig,
          status: initialStatus,
          startsAt,
          endsAt,
          createdBy: caller.isServiceToken ? null : caller.id,
        })
        .returning();

      if (!match) {
        throw new Error('Failed to create match');
      }

      const insertedPairs = await tx
        .insert(matchPairs)
        .values(
          canonicalPairs.map((p) => ({
            matchId: match.id,
            taskId: p.taskId,
            promptId: p.promptId,
            artifactAId: p.artifactAId,
            artifactBId: p.artifactBId,
          })),
        )
        .returning({ id: matchPairs.id });

      let splitSummary = null;
      if (input.generateTicketsNow) {
        const splitPlan = splitMatchPairsIntoTickets(
          insertedPairs.map((p) => p.id),
          input.splitConfig,
        );
        splitSummary = splitPlan.summary;

        for (const plannedTicket of splitPlan.tickets) {
          const [ticket] = await tx
            .insert(tickets)
            .values({
              matchId: match.id,
              sequenceNumber: plannedTicket.sequenceNumber,
              status: 'open',
              revision: 1,
            })
            .returning({ id: tickets.id });

          if (!ticket) {
            throw new Error('Failed to insert ticket');
          }

          await tx.insert(ticketItems).values(
            plannedTicket.items.map((item) => ({
              ticketId: ticket.id,
              matchPairId: item.matchPairId,
              itemOrder: item.itemOrder,
              displayOrder: item.displayOrder,
              isConsistencyCheck: item.isConsistencyCheck,
            })),
          );
        }
      }

      return { match, pairCount: insertedPairs.length, splitSummary };
    });

    return reply.code(201).send(created);
  });

  app.get('/api/admin/matches', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['admin', 'viewer']);
    if (!caller) return;

    await reconcileMatchLifecycles(db);

    const allMatches = await db.select().from(matches).orderBy(desc(matches.createdAt));
    const allPairs = await db
      .select({ id: matchPairs.id, matchId: matchPairs.matchId })
      .from(matchPairs);
    const allTickets = await db.select().from(tickets).orderBy(asc(tickets.sequenceNumber));

    const pairsByMatch = new Map<string, number>();
    for (const p of allPairs) {
      pairsByMatch.set(p.matchId, (pairsByMatch.get(p.matchId) ?? 0) + 1);
    }

    const ticketsByMatch = new Map<string, typeof allTickets>();
    for (const t of allTickets) {
      const list = ticketsByMatch.get(t.matchId) ?? [];
      list.push(t);
      ticketsByMatch.set(t.matchId, list);
    }

    return reply.send({
      matches: allMatches.map((m) => {
        const mTickets = ticketsByMatch.get(m.id) ?? [];
        const statusCounts: Record<string, number> = {};
        for (const t of mTickets) {
          statusCounts[t.status] = (statusCounts[t.status] ?? 0) + 1;
        }
        return {
          ...m,
          pairCount: pairsByMatch.get(m.id) ?? 0,
          ticketCount: mTickets.length,
          statusCounts,
        };
      }),
    });
  });

  app.get<{ Params: { id: string } }>('/api/admin/matches/:id', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['admin']);
    if (!caller) return;

    await reconcileMatchById(db, request.params.id);

    const [match] = await db
      .select()
      .from(matches)
      .where(eq(matches.id, request.params.id))
      .limit(1);
    if (!match) {
      return reply.code(404).send({ error: 'Match not found' });
    }

    const [mPairs, mTickets, allUsers] = await Promise.all([
      db.select({ id: matchPairs.id }).from(matchPairs).where(eq(matchPairs.matchId, match.id)),
      db
        .select()
        .from(tickets)
        .where(eq(tickets.matchId, match.id))
        .orderBy(asc(tickets.sequenceNumber)),
      db
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
          background: users.background,
        })
        .from(users),
    ]);

    const userMap = new Map(allUsers.map((u) => [u.id, u]));
    const ticketIds = mTickets.map((t) => t.id);
    const items =
      ticketIds.length > 0
        ? await db
            .select({
              ticketId: ticketItems.ticketId,
              displayOrder: ticketItems.displayOrder,
              isConsistencyCheck: ticketItems.isConsistencyCheck,
              domain: tasks.domain,
            })
            .from(ticketItems)
            .innerJoin(matchPairs, eq(ticketItems.matchPairId, matchPairs.id))
            .innerJoin(tasks, eq(matchPairs.taskId, tasks.id))
            .where(inArray(ticketItems.ticketId, ticketIds))
        : [];

    const itemStatsByTicket = new Map<
      string,
      { total: number; ab: number; ba: number; checks: number }
    >();
    const domainsByTicket = new Map<string, Set<string>>();
    for (const item of items) {
      const stats = itemStatsByTicket.get(item.ticketId) ?? { total: 0, ab: 0, ba: 0, checks: 0 };
      stats.total += 1;
      if (item.displayOrder === 'AB') stats.ab += 1;
      else stats.ba += 1;
      if (item.isConsistencyCheck) stats.checks += 1;
      itemStatsByTicket.set(item.ticketId, stats);

      if (item.domain) {
        const domainSet = domainsByTicket.get(item.ticketId) ?? new Set<string>();
        domainSet.add(item.domain);
        domainsByTicket.set(item.ticketId, domainSet);
      }
    }

    return reply.send({
      match,
      pairCount: mPairs.length,
      tickets: mTickets.map((t) => ({
        ...t,
        annotator: t.annotatorId ? (userMap.get(t.annotatorId) ?? null) : null,
        reviewer: t.reviewerId ? (userMap.get(t.reviewerId) ?? null) : null,
        itemStats: itemStatsByTicket.get(t.id) ?? { total: 0, ab: 0, ba: 0, checks: 0 },
        domains: [...(domainsByTicket.get(t.id) ?? [])].sort((a, b) => a.localeCompare(b)),
      })),
    });
  });

  app.patch<{ Params: { id: string } }>('/api/admin/matches/:id/status', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['admin']);
    if (!caller) return;

    const parsed = z.object({ status: MatchStatusSchema }).safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid status' });
    }

    await reconcileMatchById(db, request.params.id);

    const [existing] = await db
      .select()
      .from(matches)
      .where(eq(matches.id, request.params.id))
      .limit(1);
    if (!existing) {
      return reply.code(404).send({ error: 'Match not found' });
    }

    const now = new Date();
    const nextStatus = parsed.data.status;
    if (nextStatus === 'scheduled' && (!existing.startsAt || existing.startsAt.getTime() <= now.getTime())) {
      return reply.code(400).send({
        error: 'Set a future start time before scheduling this match.',
      });
    }

    // Launching early from scheduled/draft clears a future startsAt gate so annotators see it immediately.
    const nextStartsAt =
      nextStatus === 'active' && existing.startsAt && existing.startsAt.getTime() > now.getTime()
        ? now
        : existing.startsAt;

    if (nextStartsAt && existing.endsAt && existing.endsAt.getTime() <= nextStartsAt.getTime()) {
      return reply.code(400).send({
        error: 'End time must be after start time.',
      });
    }

    const [updated] = await db
      .update(matches)
      .set({ status: nextStatus, startsAt: nextStartsAt })
      .where(eq(matches.id, existing.id))
      .returning();

    return reply.send({ match: updated });
  });

  app.patch<{ Params: { id: string } }>(
    '/api/admin/matches/:id/schedule',
    async (request, reply) => {
      const caller = requireAnyRole(request, reply, ['admin']);
      if (!caller) return;

      const parsed = UpdateMatchScheduleRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Invalid match schedule', details: parsed.error.flatten() });
      }

      await reconcileMatchById(db, request.params.id);

      const [existing] = await db
        .select()
        .from(matches)
        .where(eq(matches.id, request.params.id))
        .limit(1);
      if (!existing) {
        return reply.code(404).send({ error: 'Match not found' });
      }

      const patchStartsAt =
        parsed.data.startsAt === undefined
          ? undefined
          : parsed.data.startsAt === null
            ? null
            : new Date(parsed.data.startsAt);
      const patchEndsAt =
        parsed.data.endsAt === undefined
          ? undefined
          : parsed.data.endsAt === null
            ? null
            : new Date(parsed.data.endsAt);

      const resolved = resolveScheduleUpdate({
        currentStatus: existing.status,
        currentStartsAt: existing.startsAt,
        currentEndsAt: existing.endsAt,
        patchStartsAt,
        patchEndsAt,
      });
      if (!resolved.ok) {
        return reply.code(resolved.statusCode).send({ error: resolved.error });
      }

      const [updated] = await db
        .update(matches)
        .set({
          startsAt: resolved.nextStartsAt,
          endsAt: resolved.nextEndsAt,
          status: resolved.nextStatus,
        })
        .where(eq(matches.id, existing.id))
        .returning();

      return reply.send({ match: updated });
    },
  );

  app.patch<{ Params: { id: string } }>('/api/admin/tickets/:id/assign', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['admin']);
    if (!caller) return;

    const parsed = AssignTicketRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid assignment payload', details: parsed.error.flatten() });
    }

    const [initialTicket] = await db
      .select()
      .from(tickets)
      .where(eq(tickets.id, request.params.id))
      .limit(1);
    if (!initialTicket) {
      return reply.code(404).send({ error: 'Ticket not found' });
    }

    await reconcileMatchById(db, initialTicket.matchId);

    const [ticket] = await db
      .select()
      .from(tickets)
      .where(eq(tickets.id, request.params.id))
      .limit(1);
    if (!ticket) {
      return reply.code(404).send({ error: 'Ticket not found' });
    }
    if (ticket.status === 'aborted' || ticket.status === 'dropped') {
      return reply.code(409).send({
        error: `Ticket has been ${ticket.status} and cannot be reassigned.`,
      });
    }

    const nextAnnotatorId =
      parsed.data.annotatorId !== undefined ? parsed.data.annotatorId : ticket.annotatorId;
    const nextReviewerId =
      parsed.data.reviewerId !== undefined ? parsed.data.reviewerId : ticket.reviewerId;

    if (nextAnnotatorId && nextReviewerId && nextAnnotatorId === nextReviewerId) {
      return reply.code(409).send({
        error: 'Conflict of interest: reviewer cannot be the same user as the annotator.',
      });
    }

    if (nextAnnotatorId && nextAnnotatorId !== ticket.annotatorId) {
      const hasOverlapConflict = await checkAnnotatorOverlapConflict(
        db,
        ticket.matchId,
        ticket.id,
        nextAnnotatorId,
      );
      if (hasOverlapConflict) {
        return reply.code(409).send({
          error:
            'Overlap conflict: this annotator is already assigned a ticket in this match sharing the same A/B pairs.',
        });
      }
    }

    const nextStatus =
      ticket.status === 'open' && nextAnnotatorId
        ? 'assigned'
        : ticket.status === 'assigned' && !nextAnnotatorId
          ? 'open'
          : ticket.status;

    const [updated] = await db
      .update(tickets)
      .set({
        annotatorId: nextAnnotatorId,
        reviewerId: nextReviewerId,
        status: nextStatus,
        assignedAt: nextAnnotatorId ? (ticket.assignedAt ?? new Date()) : null,
      })
      .where(eq(tickets.id, ticket.id))
      .returning();

    return reply.send({ ticket: updated });
  });
}

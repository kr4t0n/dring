import { ManagerOverviewQuerySchema } from '@dring/shared';
import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { DbClient } from '../db/index.js';
import {
  annotations,
  matches,
  registrationInvites,
  ticketItems,
  tickets,
  userRoles,
  users,
} from '../db/schema.js';
import { requireAnyRole } from '../plugins/auth.js';
import { buildManagerOverview } from '../services/manager-stats.js';

export function registerManagerRoutes(app: FastifyInstance, db: DbClient): void {
  app.get('/api/manager/overview', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['manager', 'admin']);
    if (!caller) return;

    const parsed = ManagerOverviewQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid manager overview filters' });
    }

    const isAdmin = caller.roles.includes('admin');
    // Non-admin managers are strictly scoped to their own managed annotators.
    const selectedManagerId = isAdmin ? (parsed.data.managerId ?? null) : caller.id;

    // Fetch managers list (for admin switcher + manager name resolution)
    const [managerRoleRows, allUsers, allInvites] = await Promise.all([
      db
        .select({ userId: userRoles.userId, role: userRoles.role })
        .from(userRoles)
        .where(inArray(userRoles.role, ['manager', 'admin'])),
      db
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
          background: users.background,
          inviteId: users.inviteId,
          managerId: users.managerId,
          isActive: users.isActive,
          approvalStatus: users.approvalStatus,
        })
        .from(users)
        .orderBy(asc(users.name)),
      db
        .select({ id: registrationInvites.id, label: registrationInvites.label })
        .from(registrationInvites),
    ]);

    const userById = new Map(allUsers.map((u) => [u.id, u]));
    const inviteLabelById = new Map(allInvites.map((inv) => [inv.id, inv.label]));

    const managerCandidateIds = new Set(managerRoleRows.map((r) => r.userId));
    const annotatorCountByManager = new Map<string, number>();
    for (const u of allUsers) {
      if (u.managerId && u.approvalStatus === 'approved') {
        annotatorCountByManager.set(u.managerId, (annotatorCountByManager.get(u.managerId) ?? 0) + 1);
      }
    }

    const managersList = isAdmin
      ? allUsers
          .filter(
            (u) =>
              u.approvalStatus === 'approved' &&
              (managerCandidateIds.has(u.id) || (annotatorCountByManager.get(u.id) ?? 0) > 0),
          )
          .map((u) => ({
            id: u.id,
            name: u.name,
            email: u.email,
            annotatorCount: annotatorCountByManager.get(u.id) ?? 0,
          }))
      : [
          {
            id: caller.id,
            name: caller.name,
            email: caller.email,
            annotatorCount: annotatorCountByManager.get(caller.id) ?? 0,
          },
        ];

    const managedAnnotators = allUsers
      .filter((u) => {
        if (u.approvalStatus !== 'approved') return false;
        if (selectedManagerId) {
          return u.managerId === selectedManagerId;
        }
        // Admin viewing all managed annotators across all managers
        return u.managerId !== null;
      })
      .map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        background: u.background,
        inviteLabel: u.inviteId ? (inviteLabelById.get(u.inviteId) ?? null) : null,
        managerId: u.managerId,
        managerName: u.managerId ? (userById.get(u.managerId)?.name ?? null) : null,
        isActive: u.isActive,
      }));

    const annotatorIds = managedAnnotators.map((a) => a.id);

    // Fetch all tickets assigned to these managed annotators (for match filter options + scoped data)
    const allTeamTicketsRaw =
      annotatorIds.length > 0
        ? await db
            .select({
              id: tickets.id,
              matchId: tickets.matchId,
              matchName: matches.name,
              matchStatus: matches.status,
              sequenceNumber: tickets.sequenceNumber,
              status: tickets.status,
              revision: tickets.revision,
              annotatorId: tickets.annotatorId,
              reviewerId: tickets.reviewerId,
              assignedAt: tickets.assignedAt,
              submittedAt: tickets.submittedAt,
              reviewedAt: tickets.reviewedAt,
            })
            .from(tickets)
            .innerJoin(matches, eq(tickets.matchId, matches.id))
            .where(and(isNotNull(tickets.annotatorId), inArray(tickets.annotatorId, annotatorIds)))
        : [];

    const matchOptionsMap = new Map<string, { id: string; name: string; status: string }>();
    for (const row of allTeamTicketsRaw) {
      if (!matchOptionsMap.has(row.matchId)) {
        matchOptionsMap.set(row.matchId, {
          id: row.matchId,
          name: row.matchName,
          status: row.matchStatus,
        });
      }
    }
    const availableMatches = [...matchOptionsMap.values()].sort((a, b) =>
      a.name.localeCompare(b.name),
    );

    const filteredTickets = parsed.data.matchId
      ? allTeamTicketsRaw.filter((t) => t.matchId === parsed.data.matchId)
      : allTeamTicketsRaw;

    const ticketIds = filteredTickets.map((t) => t.id);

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
                isDraft: annotations.isDraft,
              })
              .from(annotations)
              .where(inArray(annotations.ticketId, ticketIds)),
          ])
        : [[], []];

    const itemCountsByTicket = new Map<string, number>();
    for (const row of itemsRaw) {
      itemCountsByTicket.set(row.ticketId, (itemCountsByTicket.get(row.ticketId) ?? 0) + 1);
    }

    const overview = buildManagerOverview({
      annotators: managedAnnotators,
      tickets: filteredTickets.map((t) => ({
        id: t.id,
        matchId: t.matchId,
        matchName: t.matchName,
        sequenceNumber: t.sequenceNumber,
        status: t.status,
        revision: t.revision,
        annotatorId: t.annotatorId!,
        reviewerId: t.reviewerId,
        reviewerName: t.reviewerId ? (userById.get(t.reviewerId)?.name ?? null) : null,
        assignedAt: t.assignedAt,
        submittedAt: t.submittedAt,
        reviewedAt: t.reviewedAt,
      })),
      itemCountsByTicket,
      annotations: annsRaw,
      caller: { id: caller.id, isServiceToken: caller.isServiceToken },
    });

    return reply.send({
      selectedManagerId,
      managers: managersList,
      matches: availableMatches,
      ...overview,
    });
  });
}

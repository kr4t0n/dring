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
  userManagers,
  userRoles,
  users,
} from '../db/schema.js';
import { requireAnyRole } from '../plugins/auth.js';
import { resolveManagerRefs } from '../services/manager-access.js';
import { buildManagerOverview, computeScopedAnnotatorQuality } from '../services/manager-stats.js';
import { reconcileMatchLifecycles } from '../services/match-lifecycle.js';
import { loadComparisonRecords } from './benchmark.js';

export function registerManagerRoutes(app: FastifyInstance, db: DbClient): void {
  app.get('/api/manager/overview', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['manager', 'admin']);
    if (!caller) return;

    const parsed = ManagerOverviewQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid manager overview filters' });
    }

    await reconcileMatchLifecycles(db);

    const isAdmin = caller.roles.includes('admin');
    // Non-admin managers are strictly scoped to their own managed annotators.
    const selectedManagerId = isAdmin ? (parsed.data.managerId ?? null) : caller.id;

    // Fetch managers list, users, user-manager edges, and invites
    const [managerRoleRows, allUsers, allUserManagers, allInvites] = await Promise.all([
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
          isActive: users.isActive,
          approvalStatus: users.approvalStatus,
        })
        .from(users)
        .orderBy(asc(users.name)),
      db
        .select({ userId: userManagers.userId, managerId: userManagers.managerId })
        .from(userManagers),
      db
        .select({ id: registrationInvites.id, label: registrationInvites.label })
        .from(registrationInvites),
    ]);

    const userById = new Map(allUsers.map((u) => [u.id, u]));
    const userNameById = new Map(allUsers.map((u) => [u.id, u.name]));
    const inviteLabelById = new Map(allInvites.map((inv) => [inv.id, inv.label]));

    const managerIdsByUser = new Map<string, Set<string>>();
    const annotatorIdsByManager = new Map<string, Set<string>>();
    for (const edge of allUserManagers) {
      const targetUser = userById.get(edge.userId);
      if (!targetUser) continue;

      const userMgrs = managerIdsByUser.get(edge.userId) ?? new Set<string>();
      userMgrs.add(edge.managerId);
      managerIdsByUser.set(edge.userId, userMgrs);

      if (targetUser.approvalStatus === 'approved') {
        const managedSet = annotatorIdsByManager.get(edge.managerId) ?? new Set<string>();
        managedSet.add(edge.userId);
        annotatorIdsByManager.set(edge.managerId, managedSet);
      }
    }

    const managerCandidateIds = new Set(managerRoleRows.map((r) => r.userId));

    const managersList = isAdmin
      ? allUsers
          .filter(
            (u) =>
              u.approvalStatus === 'approved' &&
              (managerCandidateIds.has(u.id) || (annotatorIdsByManager.get(u.id)?.size ?? 0) > 0),
          )
          .map((u) => ({
            id: u.id,
            name: u.name,
            email: u.email,
            annotatorCount: annotatorIdsByManager.get(u.id)?.size ?? 0,
          }))
      : [
          {
            id: caller.id,
            name: caller.name,
            email: caller.email,
            annotatorCount: annotatorIdsByManager.get(caller.id)?.size ?? 0,
          },
        ];

    // Deduplicated by user.id even when an annotator reports to multiple managers,
    // ensuring Admin's "All Managers" summary never double-counts shared annotators.
    const managedAnnotators = allUsers
      .filter((u) => {
        if (u.approvalStatus !== 'approved') return false;
        const mgrs = managerIdsByUser.get(u.id);
        if (!mgrs || mgrs.size === 0) return false;
        if (selectedManagerId) {
          return mgrs.has(selectedManagerId);
        }
        return true;
      })
      .map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        background: u.background,
        inviteLabel: u.inviteId ? (inviteLabelById.get(u.inviteId) ?? null) : null,
        managers: resolveManagerRefs(managerIdsByUser.get(u.id) ?? [], userNameById),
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

    const annotatorIdSet = new Set(annotatorIds);
    const qualityMatchIds = parsed.data.matchId
      ? matchOptionsMap.has(parsed.data.matchId)
        ? [parsed.data.matchId]
        : []
      : availableMatches.map((m) => m.id);

    const qualityComparisons =
      annotatorIdSet.size > 0 && qualityMatchIds.length > 0
        ? await loadComparisonRecords(db, {
            matchId: parsed.data.matchId,
            matchIds: parsed.data.matchId ? undefined : qualityMatchIds,
            includeUnapproved: parsed.data.includeUnapproved,
          })
        : [];

    const annotatorQuality = computeScopedAnnotatorQuality(qualityComparisons, annotatorIdSet);

    return reply.send({
      selectedManagerId,
      managers: managersList,
      matches: availableMatches,
      ...overview,
      annotatorQuality,
    });
  });
}

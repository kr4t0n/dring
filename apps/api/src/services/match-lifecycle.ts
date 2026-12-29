import type { MatchStatus, TicketStatus } from '@dring/shared';
import { and, eq, gt, inArray, isNotNull, isNull, lte, or } from 'drizzle-orm';
import type { DbClient } from '../db/index.js';
import { matches, tickets } from '../db/schema.js';

/**
 * Only tickets that have NEVER been submitted are auto-dropped when a match's
 * end time is reached. Tickets that were already submitted (including rejected
 * tickets awaiting revision) are never auto-dropped.
 */
export const DROPPABLE_TICKET_STATUSES = ['open', 'assigned', 'in_progress'] as const;

export function resolveInitialMatchStatus(params: {
  generateTicketsNow: boolean;
  startsAt: Date | null;
  now?: Date;
}): MatchStatus {
  if (!params.generateTicketsNow) {
    return 'draft';
  }
  const now = params.now ?? new Date();
  if (params.startsAt && params.startsAt.getTime() > now.getTime()) {
    return 'scheduled';
  }
  return 'active';
}

export function validateMatchScheduleWindow(params: {
  startsAt: Date | null;
  endsAt: Date | null;
  now?: Date;
}): { ok: true } | { ok: false; error: string } {
  const now = params.now ?? new Date();
  if (params.startsAt && params.endsAt && params.endsAt.getTime() <= params.startsAt.getTime()) {
    return { ok: false, error: 'End time must be after start time.' };
  }
  if (params.endsAt && params.endsAt.getTime() <= now.getTime()) {
    return { ok: false, error: 'End time must be in the future.' };
  }
  return { ok: true };
}

export function resolveScheduleUpdate(params: {
  currentStatus: MatchStatus;
  currentStartsAt: Date | null;
  currentEndsAt: Date | null;
  patchStartsAt?: Date | null;
  patchEndsAt?: Date | null;
  now?: Date;
}):
  | { ok: true; nextStartsAt: Date | null; nextEndsAt: Date | null; nextStatus: MatchStatus }
  | { ok: false; statusCode: 400 | 409; error: string } {
  const now = params.now ?? new Date();

  if (params.currentStatus === 'completed' || params.currentStatus === 'archived') {
    return {
      ok: false,
      statusCode: 409,
      error: `Cannot update schedule for a match in status "${params.currentStatus}".`,
    };
  }

  const nextStartsAt =
    params.patchStartsAt !== undefined ? params.patchStartsAt : params.currentStartsAt;
  const nextEndsAt = params.patchEndsAt !== undefined ? params.patchEndsAt : params.currentEndsAt;

  if (params.currentStatus === 'active' && params.patchStartsAt !== undefined) {
    const prevMs = params.currentStartsAt?.getTime() ?? null;
    const nextMs = nextStartsAt?.getTime() ?? null;
    if (prevMs !== nextMs) {
      return {
        ok: false,
        statusCode: 409,
        error: 'Start time cannot be changed after a match is already active.',
      };
    }
  }

  const windowCheck = validateMatchScheduleWindow({
    startsAt: nextStartsAt,
    endsAt: nextEndsAt,
    now,
  });
  if (!windowCheck.ok) {
    return { ok: false, statusCode: 400, error: windowCheck.error };
  }

  let nextStatus: MatchStatus = params.currentStatus;
  if (
    params.currentStatus === 'scheduled' &&
    (!nextStartsAt || nextStartsAt.getTime() <= now.getTime())
  ) {
    nextStatus = 'active';
  }

  return { ok: true, nextStartsAt, nextEndsAt, nextStatus };
}

/**
 * Annotators cannot see draft, scheduled, or archived matches, nor any match
 * whose startsAt is still in the future.
 */
export function canAnnotatorViewMatch(
  match: { status: MatchStatus; startsAt: Date | null },
  now: Date = new Date(),
): boolean {
  if (match.status === 'draft' || match.status === 'scheduled' || match.status === 'archived') {
    return false;
  }
  if (match.startsAt && match.startsAt.getTime() > now.getTime()) {
    return false;
  }
  return true;
}

export type AnnotatorActionDenialCode =
  | 'not_started'
  | 'ended'
  | 'inactive_match'
  | 'dropped'
  | 'invalid_status';

export function evaluateAnnotatorTicketAction(params: {
  matchStatus: MatchStatus;
  startsAt: Date | null;
  endsAt: Date | null;
  ticketStatus: TicketStatus;
  action: 'claim' | 'edit' | 'submit';
  now?: Date;
}): { allowed: true } | { allowed: false; code: AnnotatorActionDenialCode; message: string } {
  const now = params.now ?? new Date();

  if (params.ticketStatus === 'dropped') {
    return {
      allowed: false,
      code: 'dropped',
      message: 'This ticket was dropped because the match deadline passed before submission.',
    };
  }

  if (
    params.matchStatus === 'draft' ||
    params.matchStatus === 'scheduled' ||
    (params.startsAt && params.startsAt.getTime() > now.getTime())
  ) {
    return {
      allowed: false,
      code: 'not_started',
      message: 'This match has not started yet.',
    };
  }

  if (params.matchStatus === 'archived') {
    return {
      allowed: false,
      code: 'inactive_match',
      message: 'This match is archived and no longer accepts annotations.',
    };
  }

  const deadlinePassed = Boolean(params.endsAt && params.endsAt.getTime() <= now.getTime());

  if (params.action === 'claim') {
    if (params.matchStatus !== 'active' || deadlinePassed) {
      return {
        allowed: false,
        code: 'ended',
        message: 'This match has ended and no longer accepts new claims.',
      };
    }
    if (params.ticketStatus !== 'open') {
      return {
        allowed: false,
        code: 'invalid_status',
        message: 'Ticket is no longer open for claiming',
      };
    }
    return { allowed: true };
  }

  // Edit / Submit:
  // Rejected tickets were already submitted before deadline and remain revisable even after endsAt.
  if (params.ticketStatus === 'rejected') {
    return { allowed: true };
  }

  if (params.ticketStatus !== 'assigned' && params.ticketStatus !== 'in_progress') {
    return {
      allowed: false,
      code: 'invalid_status',
      message:
        params.action === 'submit'
          ? `Ticket in status "${params.ticketStatus}" cannot be submitted`
          : `Ticket in status "${params.ticketStatus}" cannot be edited`,
    };
  }

  if (params.matchStatus !== 'active' || deadlinePassed) {
    return {
      allowed: false,
      code: 'ended',
      message: 'Match deadline has passed; unsubmitted tickets have been dropped.',
    };
  }

  return { allowed: true };
}

export interface MatchLifecycleReconcileResult {
  activatedMatchIds: string[];
  completedMatchIds: string[];
  droppedTicketCount: number;
}

/**
 * Idempotently transitions due scheduled matches to active and expired matches
 * to completed while dropping never-submitted tickets (open, assigned, in_progress).
 * Safe to invoke concurrently across multiple API replicas.
 */
export async function reconcileMatchLifecycles(
  db: DbClient,
  now: Date = new Date(),
): Promise<MatchLifecycleReconcileResult> {
  const activated = await db
    .update(matches)
    .set({ status: 'active' })
    .where(
      and(
        eq(matches.status, 'scheduled'),
        isNotNull(matches.startsAt),
        lte(matches.startsAt, now),
        or(isNull(matches.endsAt), gt(matches.endsAt, now)),
      ),
    )
    .returning({ id: matches.id });

  const expiredResult = await db.transaction(async (tx) => {
    const completed = await tx
      .update(matches)
      .set({ status: 'completed' })
      .where(
        and(
          inArray(matches.status, ['scheduled', 'active']),
          isNotNull(matches.endsAt),
          lte(matches.endsAt, now),
        ),
      )
      .returning({ id: matches.id });

    const completedMatchIds = completed.map((m) => m.id);
    if (completedMatchIds.length === 0) {
      return { completedMatchIds: [] as string[], droppedTicketCount: 0 };
    }

    const dropped = await tx
      .update(tickets)
      .set({ status: 'dropped', droppedAt: now })
      .where(
        and(
          inArray(tickets.matchId, completedMatchIds),
          inArray(tickets.status, [...DROPPABLE_TICKET_STATUSES]),
        ),
      )
      .returning({ id: tickets.id });

    return { completedMatchIds, droppedTicketCount: dropped.length };
  });

  return {
    activatedMatchIds: activated.map((m) => m.id),
    completedMatchIds: expiredResult.completedMatchIds,
    droppedTicketCount: expiredResult.droppedTicketCount,
  };
}

/**
 * Fast single-match lifecycle reconciliation for request-time guards on
 * workspace, claim, autosave, submit, and match detail endpoints.
 */
export async function reconcileMatchById(
  db: DbClient,
  matchId: string,
  now: Date = new Date(),
): Promise<void> {
  await db
    .update(matches)
    .set({ status: 'active' })
    .where(
      and(
        eq(matches.id, matchId),
        eq(matches.status, 'scheduled'),
        isNotNull(matches.startsAt),
        lte(matches.startsAt, now),
        or(isNull(matches.endsAt), gt(matches.endsAt, now)),
      ),
    );

  await db.transaction(async (tx) => {
    const completed = await tx
      .update(matches)
      .set({ status: 'completed' })
      .where(
        and(
          eq(matches.id, matchId),
          inArray(matches.status, ['scheduled', 'active']),
          isNotNull(matches.endsAt),
          lte(matches.endsAt, now),
        ),
      )
      .returning({ id: matches.id });

    if (completed.length === 0) return;

    await tx
      .update(tickets)
      .set({ status: 'dropped', droppedAt: now })
      .where(
        and(
          eq(tickets.matchId, matchId),
          inArray(tickets.status, [...DROPPABLE_TICKET_STATUSES]),
        ),
      );
  });
}

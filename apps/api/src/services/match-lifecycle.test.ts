import { CreateMatchRequestSchema, UpdateMatchScheduleRequestSchema } from '@dring/shared';
import { describe, expect, it } from 'vitest';
import {
  DROPPABLE_TICKET_STATUSES,
  canAnnotatorViewMatch,
  evaluateAnnotatorTicketAction,
  resolveInitialMatchStatus,
  resolveScheduleUpdate,
  validateMatchScheduleWindow,
} from './match-lifecycle.js';

describe('match-lifecycle', () => {
  const now = new Date('2026-12-29T12:00:00Z');
  const past = new Date('2026-12-29T10:00:00Z');
  const future1 = new Date('2026-12-29T14:00:00Z');
  const future2 = new Date('2026-12-29T18:00:00Z');

  it('drops only never-submitted ticket statuses (never submitted/approved/rejected/aborted)', () => {
    expect([...DROPPABLE_TICKET_STATUSES]).toEqual(['open', 'assigned', 'in_progress']);
  });

  it('resolves initial match status based on generateTicketsNow and startsAt', () => {
    expect(
      resolveInitialMatchStatus({ generateTicketsNow: false, startsAt: future1, now }),
    ).toBe('draft');
    expect(
      resolveInitialMatchStatus({ generateTicketsNow: true, startsAt: null, now }),
    ).toBe('active');
    expect(
      resolveInitialMatchStatus({ generateTicketsNow: true, startsAt: past, now }),
    ).toBe('active');
    expect(
      resolveInitialMatchStatus({ generateTicketsNow: true, startsAt: now, now }),
    ).toBe('active');
    expect(
      resolveInitialMatchStatus({ generateTicketsNow: true, startsAt: future1, now }),
    ).toBe('scheduled');
  });

  it('validates schedule window constraints', () => {
    expect(validateMatchScheduleWindow({ startsAt: null, endsAt: null, now })).toEqual({
      ok: true,
    });
    expect(validateMatchScheduleWindow({ startsAt: future1, endsAt: future2, now })).toEqual({
      ok: true,
    });
    expect(validateMatchScheduleWindow({ startsAt: future2, endsAt: future1, now }).ok).toBe(false);
    expect(validateMatchScheduleWindow({ startsAt: null, endsAt: past, now }).ok).toBe(false);
    expect(validateMatchScheduleWindow({ startsAt: null, endsAt: now, now }).ok).toBe(false);
  });

  it('handles schedule updates across scheduled, active, draft, and completed matches', () => {
    // Scheduled match moved to start now activates immediately
    const activated = resolveScheduleUpdate({
      currentStatus: 'scheduled',
      currentStartsAt: future1,
      currentEndsAt: future2,
      patchStartsAt: null,
      now,
    });
    expect(activated).toEqual({
      ok: true,
      nextStartsAt: null,
      nextEndsAt: future2,
      nextStatus: 'active',
    });

    // Active match can extend endsAt, but cannot change startsAt
    const extended = resolveScheduleUpdate({
      currentStatus: 'active',
      currentStartsAt: past,
      currentEndsAt: future1,
      patchEndsAt: future2,
      now,
    });
    expect(extended).toEqual({
      ok: true,
      nextStartsAt: past,
      nextEndsAt: future2,
      nextStatus: 'active',
    });

    const badStartChange = resolveScheduleUpdate({
      currentStatus: 'active',
      currentStartsAt: past,
      currentEndsAt: future1,
      patchStartsAt: future1,
      now,
    });
    expect(badStartChange.ok).toBe(false);

    // Completed match cannot edit schedule
    const completedUpdate = resolveScheduleUpdate({
      currentStatus: 'completed',
      currentStartsAt: past,
      currentEndsAt: past,
      patchEndsAt: future2,
      now,
    });
    expect(completedUpdate.ok).toBe(false);
  });

  it('hides draft, scheduled, archived, and future-start matches from annotators', () => {
    expect(canAnnotatorViewMatch({ status: 'draft', startsAt: null }, now)).toBe(false);
    expect(canAnnotatorViewMatch({ status: 'scheduled', startsAt: future1 }, now)).toBe(false);
    expect(canAnnotatorViewMatch({ status: 'archived', startsAt: past }, now)).toBe(false);
    expect(canAnnotatorViewMatch({ status: 'active', startsAt: future1 }, now)).toBe(false);
    expect(canAnnotatorViewMatch({ status: 'active', startsAt: past }, now)).toBe(true);
    expect(canAnnotatorViewMatch({ status: 'active', startsAt: null }, now)).toBe(true);
    expect(canAnnotatorViewMatch({ status: 'completed', startsAt: past }, now)).toBe(true);
  });

  it('enforces annotator claim/edit/submit rules including rejected revision grace after endsAt', () => {
    // Scheduled match blocks claim/edit/submit
    expect(
      evaluateAnnotatorTicketAction({
        matchStatus: 'scheduled',
        startsAt: future1,
        endsAt: future2,
        ticketStatus: 'assigned',
        action: 'edit',
        now,
      }),
    ).toMatchObject({ allowed: false, code: 'not_started' });

    // Expired match blocks claim, edit, and submit for assigned/in_progress
    expect(
      evaluateAnnotatorTicketAction({
        matchStatus: 'active',
        startsAt: past,
        endsAt: past,
        ticketStatus: 'in_progress',
        action: 'submit',
        now,
      }),
    ).toMatchObject({ allowed: false, code: 'ended' });

    // Dropped ticket always blocked
    expect(
      evaluateAnnotatorTicketAction({
        matchStatus: 'completed',
        startsAt: past,
        endsAt: past,
        ticketStatus: 'dropped',
        action: 'edit',
        now,
      }),
    ).toMatchObject({ allowed: false, code: 'dropped' });

    // Rejected ticket (submitted prior to deadline) remains editable & submittable after endsAt
    expect(
      evaluateAnnotatorTicketAction({
        matchStatus: 'completed',
        startsAt: past,
        endsAt: past,
        ticketStatus: 'rejected',
        action: 'edit',
        now,
      }),
    ).toEqual({ allowed: true });

    expect(
      evaluateAnnotatorTicketAction({
        matchStatus: 'completed',
        startsAt: past,
        endsAt: past,
        ticketStatus: 'rejected',
        action: 'submit',
        now,
      }),
    ).toEqual({ allowed: true });
  });

  it('validates shared match schedule schemas', () => {
    expect(
      CreateMatchRequestSchema.safeParse({
        name: 'Wave 4',
        startsAt: future1.toISOString(),
        endsAt: future2.toISOString(),
      }).success,
    ).toBe(true);

    expect(
      CreateMatchRequestSchema.safeParse({
        name: 'Invalid Window',
        startsAt: future2.toISOString(),
        endsAt: future1.toISOString(),
      }).success,
    ).toBe(false);

    expect(
      UpdateMatchScheduleRequestSchema.safeParse({
        startsAt: future2.toISOString(),
        endsAt: future1.toISOString(),
      }).success,
    ).toBe(false);
  });
});

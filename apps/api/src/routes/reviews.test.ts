import { describe, expect, it } from 'vitest';
import { evaluateReviewerTicketAccess } from './reviews.js';

describe('evaluateReviewerTicketAccess', () => {
  const reviewerA = { id: 'rev-a', roles: ['reviewer'] as const };
  const reviewerB = { id: 'rev-b', roles: ['reviewer'] as const };
  const adminUser = { id: 'admin-1', roles: ['admin'] as const };
  const dualUser = { id: 'dual-1', roles: ['annotator', 'reviewer'] as const };
  const serviceToken = { id: 'service:admin-api-token', roles: ['admin', 'viewer'] as const, isServiceToken: true };

  it('allows the assigned reviewer to inspect and submit', () => {
    const ticket = { annotatorId: 'ann-1', reviewerId: 'rev-a' };
    expect(evaluateReviewerTicketAccess(reviewerA, ticket, 'inspect')).toEqual({ allowed: true });
    expect(evaluateReviewerTicketAccess(reviewerA, ticket, 'submit')).toEqual({ allowed: true });
  });

  it('blocks other non-admin reviewers when a ticket is assigned to a specific reviewer', () => {
    const ticket = { annotatorId: 'ann-1', reviewerId: 'rev-a' };
    expect(evaluateReviewerTicketAccess(reviewerB, ticket, 'inspect')).toEqual({
      allowed: false,
      reason: 'assigned_to_other',
    });
    expect(evaluateReviewerTicketAccess(reviewerB, ticket, 'submit')).toEqual({
      allowed: false,
      reason: 'assigned_to_other',
    });
  });

  it('allows any non-annotator reviewer when reviewerId is unassigned (open review pool)', () => {
    const ticket = { annotatorId: 'ann-1', reviewerId: null };
    expect(evaluateReviewerTicketAccess(reviewerA, ticket, 'inspect')).toEqual({ allowed: true });
    expect(evaluateReviewerTicketAccess(reviewerB, ticket, 'submit')).toEqual({ allowed: true });
  });

  it('allows admins to inspect and review tickets even when assigned to another reviewer', () => {
    const ticket = { annotatorId: 'ann-1', reviewerId: 'rev-a' };
    expect(evaluateReviewerTicketAccess(adminUser, ticket, 'inspect')).toEqual({ allowed: true });
    expect(evaluateReviewerTicketAccess(adminUser, ticket, 'submit')).toEqual({ allowed: true });
  });

  it('prevents self-review for both reviewers and admins on submit, while letting admins inspect', () => {
    const selfReviewerTicket = { annotatorId: 'dual-1', reviewerId: null };
    expect(evaluateReviewerTicketAccess(dualUser, selfReviewerTicket, 'inspect')).toEqual({
      allowed: false,
      reason: 'self_review',
    });
    expect(evaluateReviewerTicketAccess(dualUser, selfReviewerTicket, 'submit')).toEqual({
      allowed: false,
      reason: 'self_review',
    });

    const selfAdminTicket = { annotatorId: 'admin-1', reviewerId: null };
    expect(evaluateReviewerTicketAccess(adminUser, selfAdminTicket, 'inspect')).toEqual({
      allowed: true,
    });
    expect(evaluateReviewerTicketAccess(adminUser, selfAdminTicket, 'submit')).toEqual({
      allowed: false,
      reason: 'self_review',
    });
  });

  it('allows service admin token on inspect checks', () => {
    const ticket = { annotatorId: 'ann-1', reviewerId: 'rev-a' };
    expect(evaluateReviewerTicketAccess(serviceToken, ticket, 'inspect')).toEqual({ allowed: true });
  });

  it('allows a manager to inspect and review their managed annotators even when another reviewer is assigned', () => {
    const managerOnly = { id: 'mgr-1', roles: ['manager'] as const };
    const ticket = { annotatorId: 'ann-1', reviewerId: 'rev-a' };

    expect(
      evaluateReviewerTicketAccess(managerOnly, ticket, 'inspect', { isManagedAnnotator: true }),
    ).toEqual({ allowed: true });
    expect(
      evaluateReviewerTicketAccess(managerOnly, ticket, 'submit', { isManagedAnnotator: true }),
    ).toEqual({ allowed: true });

    // Unmanaged annotator is blocked for manager-only caller
    expect(
      evaluateReviewerTicketAccess(managerOnly, ticket, 'inspect', { isManagedAnnotator: false }),
    ).toEqual({ allowed: false, reason: 'not_managed' });
    expect(
      evaluateReviewerTicketAccess(managerOnly, ticket, 'submit', { isManagedAnnotator: false }),
    ).toEqual({ allowed: false, reason: 'not_managed' });

    // Manager still cannot self-review their own annotations
    const selfTicket = { annotatorId: 'mgr-1', reviewerId: null };
    expect(
      evaluateReviewerTicketAccess(managerOnly, selfTicket, 'submit', { isManagedAnnotator: true }),
    ).toEqual({ allowed: false, reason: 'self_review' });
  });
});

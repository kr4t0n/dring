import { describe, expect, it } from 'vitest';
import { resolveManagerRefs, validateManagerCandidateRows } from './manager-access.js';

describe('validateManagerCandidateRows', () => {
  const usersById = new Map([
    ['m1', { id: 'm1', name: 'Alice Manager', approvalStatus: 'approved' }],
    ['m2', { id: 'm2', name: 'Bob Former', approvalStatus: 'approved' }],
    ['m3', { id: 'm3', name: 'Carol Former', approvalStatus: 'approved' }],
    ['m4', { id: 'm4', name: 'Dave Pending', approvalStatus: 'pending' }],
    ['ann', { id: 'ann', name: 'Eve Annotator', approvalStatus: 'approved' }],
  ]);

  const rolesByUserId = new Map<string, ReadonlySet<string>>([
    ['m1', new Set(['manager'])],
    ['m2', new Set(['annotator'])], // lost manager role
    ['m3', new Set(['annotator'])], // lost manager role
    ['m4', new Set(['manager'])],
    ['ann', new Set(['annotator'])],
  ]);

  it('rejects self-assignment even when other IDs are valid', () => {
    const res = validateManagerCandidateRows({
      rawManagerIds: ['m1', 'ann'],
      excludeUserId: 'ann',
      usersById,
      rolesByUserId,
    });
    expect(res.ok).toBe(false);
  });

  it('rejects newly adding a user without manager/admin role or not approved', () => {
    const nonMgr = validateManagerCandidateRows({
      rawManagerIds: ['m2'],
      usersById,
      rolesByUserId,
    });
    expect(nonMgr.ok).toBe(false);

    const pendingMgr = validateManagerCandidateRows({
      rawManagerIds: ['m4'],
      usersById,
      rolesByUserId,
    });
    expect(pendingMgr.ok).toBe(false);
  });

  it('allows removing one former manager while another former manager is retained (no deadlock)', () => {
    const res = validateManagerCandidateRows({
      rawManagerIds: ['m2'],
      excludeUserId: 'ann',
      existingManagerIds: new Set(['m2', 'm3']),
      usersById,
      rolesByUserId,
    });
    expect(res).toEqual({
      ok: true,
      managers: [{ id: 'm2', name: 'Bob Former' }],
    });
  });

  it('allows adding a valid manager alongside a retained former manager, but rejects adding a new former manager', () => {
    const addValid = validateManagerCandidateRows({
      rawManagerIds: ['m2', 'm1'],
      excludeUserId: 'ann',
      existingManagerIds: new Set(['m2']),
      usersById,
      rolesByUserId,
    });
    expect(addValid).toEqual({
      ok: true,
      managers: [
        { id: 'm1', name: 'Alice Manager' },
        { id: 'm2', name: 'Bob Former' },
      ],
    });

    const addInvalid = validateManagerCandidateRows({
      rawManagerIds: ['m2', 'm3'],
      excludeUserId: 'ann',
      existingManagerIds: new Set(['m2']),
      usersById,
      rolesByUserId,
    });
    expect(addInvalid.ok).toBe(false);
  });

  it('deduplicates manager IDs and gracefully omits deleted retained managers', () => {
    const res = validateManagerCandidateRows({
      rawManagerIds: ['m1', 'm1', 'deleted-former-id'],
      existingManagerIds: new Set(['deleted-former-id']),
      usersById,
      rolesByUserId,
    });
    expect(res).toEqual({
      ok: true,
      managers: [{ id: 'm1', name: 'Alice Manager' }],
    });
  });
});

describe('resolveManagerRefs', () => {
  it('deduplicates, omits unknown IDs, and sorts by manager name', () => {
    const refs = resolveManagerRefs(
      ['b', 'a', 'b', 'missing'],
      new Map([
        ['a', 'Alice'],
        ['b', 'Bob'],
      ]),
    );
    expect(refs).toEqual([
      { id: 'a', name: 'Alice' },
      { id: 'b', name: 'Bob' },
    ]);
  });
});

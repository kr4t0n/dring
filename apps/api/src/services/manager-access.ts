import { and, eq, inArray } from 'drizzle-orm';
import type { DbClient } from '../db/index.js';
import { userManagers, userRoles, users } from '../db/schema.js';

export interface ManagerRef {
  id: string;
  name: string;
}

export interface ValidateManagerCandidatesOptions {
  excludeUserId?: string;
  existingManagerIds?: ReadonlySet<string>;
}

export async function isUserManagedBy(
  db: DbClient,
  annotatorId: string,
  managerId: string,
): Promise<boolean> {
  const rows = await db
    .select({ managerId: userManagers.managerId })
    .from(userManagers)
    .where(and(eq(userManagers.userId, annotatorId), eq(userManagers.managerId, managerId)))
    .limit(1);
  return rows.length > 0;
}

export function validateManagerCandidateRows(params: {
  rawManagerIds: string[] | undefined;
  excludeUserId?: string;
  existingManagerIds?: ReadonlySet<string>;
  usersById: ReadonlyMap<string, { id: string; name: string; approvalStatus: string }>;
  rolesByUserId: ReadonlyMap<string, ReadonlySet<string>>;
}): { ok: true; managers: ManagerRef[] } | { ok: false; error: string } {
  const uniqueIds = [...new Set(params.rawManagerIds ?? [])];
  if (uniqueIds.length === 0) {
    return { ok: true, managers: [] };
  }

  if (params.excludeUserId && uniqueIds.includes(params.excludeUserId)) {
    return { ok: false, error: 'A user cannot be assigned as their own manager.' };
  }

  const existingSet = params.existingManagerIds;
  const addedIds = existingSet ? uniqueIds.filter((id) => !existingSet.has(id)) : uniqueIds;
  const retainedIds = existingSet ? uniqueIds.filter((id) => existingSet.has(id)) : [];

  for (const id of addedIds) {
    const mgr = params.usersById.get(id);
    if (!mgr || mgr.approvalStatus !== 'approved') {
      return {
        ok: false,
        error: 'One or more selected manager accounts were not found or are not approved.',
      };
    }
  }

  for (const id of addedIds) {
    const roles = params.rolesByUserId.get(id);
    if (!roles || (!roles.has('manager') && !roles.has('admin'))) {
      return {
        ok: false,
        error: 'Selected users must hold the manager or admin role before managing annotators.',
      };
    }
  }

  const managers: ManagerRef[] = [...addedIds, ...retainedIds]
    .filter((id) => params.usersById.has(id))
    .map((id) => ({ id, name: params.usersById.get(id)!.name }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return { ok: true, managers };
}

export async function validateManagerCandidates(
  db: DbClient,
  rawManagerIds: string[] | undefined,
  options?: ValidateManagerCandidatesOptions,
): Promise<{ ok: true; managers: ManagerRef[] } | { ok: false; error: string }> {
  const uniqueIds = [...new Set(rawManagerIds ?? [])];
  if (uniqueIds.length === 0) {
    return { ok: true, managers: [] };
  }

  if (options?.excludeUserId && uniqueIds.includes(options.excludeUserId)) {
    return { ok: false, error: 'A user cannot be assigned as their own manager.' };
  }

  const existingSet = options?.existingManagerIds;
  const addedIds = existingSet ? uniqueIds.filter((id) => !existingSet.has(id)) : uniqueIds;

  const [mgrRows, roleRows] = await Promise.all([
    db
      .select({ id: users.id, name: users.name, approvalStatus: users.approvalStatus })
      .from(users)
      .where(inArray(users.id, uniqueIds)),
    addedIds.length > 0
      ? db
          .select({ userId: userRoles.userId, role: userRoles.role })
          .from(userRoles)
          .where(inArray(userRoles.userId, addedIds))
      : Promise.resolve([]),
  ]);

  const usersById = new Map(mgrRows.map((m) => [m.id, m]));
  const rolesByUserId = new Map<string, Set<string>>();
  for (const r of roleRows) {
    const set = rolesByUserId.get(r.userId) ?? new Set<string>();
    set.add(r.role);
    rolesByUserId.set(r.userId, set);
  }

  return validateManagerCandidateRows({
    rawManagerIds: uniqueIds,
    excludeUserId: options?.excludeUserId,
    existingManagerIds: existingSet,
    usersById,
    rolesByUserId,
  });
}

export function resolveManagerRefs(
  managerIds: Iterable<string>,
  userNameById: ReadonlyMap<string, string>,
): ManagerRef[] {
  const seen = new Set<string>();
  const refs: ManagerRef[] = [];
  for (const id of managerIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    const name = userNameById.get(id);
    if (name !== undefined) {
      refs.push({ id, name });
    }
  }
  return refs.sort((a, b) => a.name.localeCompare(b.name));
}

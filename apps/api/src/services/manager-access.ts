import { and, eq, inArray } from 'drizzle-orm';
import type { DbClient } from '../db/index.js';
import { userManagers, userRoles, users } from '../db/schema.js';

export interface ManagerRef {
  id: string;
  name: string;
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

export async function validateManagerCandidates(
  db: DbClient,
  rawManagerIds: string[] | undefined,
  excludeUserId?: string,
): Promise<{ ok: true; managers: ManagerRef[] } | { ok: false; error: string }> {
  const uniqueIds = [...new Set(rawManagerIds ?? [])];
  if (uniqueIds.length === 0) {
    return { ok: true, managers: [] };
  }

  if (excludeUserId && uniqueIds.includes(excludeUserId)) {
    return { ok: false, error: 'A user cannot be assigned as their own manager.' };
  }

  const [mgrRows, roleRows] = await Promise.all([
    db
      .select({ id: users.id, name: users.name, approvalStatus: users.approvalStatus })
      .from(users)
      .where(inArray(users.id, uniqueIds)),
    db
      .select({ userId: userRoles.userId, role: userRoles.role })
      .from(userRoles)
      .where(inArray(userRoles.userId, uniqueIds)),
  ]);

  const mgrById = new Map(mgrRows.map((m) => [m.id, m]));
  for (const id of uniqueIds) {
    const mgr = mgrById.get(id);
    if (!mgr || mgr.approvalStatus !== 'approved') {
      return { ok: false, error: 'One or more selected manager accounts were not found or are not approved.' };
    }
  }

  const rolesByUser = new Map<string, Set<string>>();
  for (const r of roleRows) {
    const set = rolesByUser.get(r.userId) ?? new Set<string>();
    set.add(r.role);
    rolesByUser.set(r.userId, set);
  }

  for (const id of uniqueIds) {
    const roles = rolesByUser.get(id);
    if (!roles || (!roles.has('manager') && !roles.has('admin'))) {
      return {
        ok: false,
        error: 'Selected users must hold the manager or admin role before managing annotators.',
      };
    }
  }

  const managers: ManagerRef[] = uniqueIds
    .map((id) => ({ id, name: mgrById.get(id)!.name }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return { ok: true, managers };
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

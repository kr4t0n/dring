import {
  BulkAssignManagerRequestSchema,
  CreateInviteRequestSchema,
  CreateUserRequestSchema,
  UpdateUserRequestSchema,
  UpdateUserRolesRequestSchema,
  type InviteRole,
} from '@dring/shared';
import { and, asc, desc, eq, inArray, or } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { DbClient } from '../db/index.js';
import {
  registrationInviteManagers,
  registrationInvites,
  userManagers,
  userRoles,
  users,
} from '../db/schema.js';
import { requireAnyRole } from '../plugins/auth.js';
import {
  resolveManagerRefs,
  validateManagerCandidates,
  type ManagerRef,
} from '../services/manager-access.js';
import { hashPassword } from '../services/password.js';
import {
  canonicalizeEmail,
  computeDuplicateSignals,
  evaluateInviteStatus,
  generateInviteCode,
  normalizeEmail,
} from '../services/registration.js';

function serializeInvite(
  invite: typeof registrationInvites.$inferSelect,
  managers: ManagerRef[] = [],
) {
  return {
    id: invite.id,
    code: invite.code,
    label: invite.label,
    mode: invite.maxUses === 1 ? ('single_use' as const) : ('cohort' as const),
    roles: invite.roles,
    maxUses: invite.maxUses,
    usedCount: invite.usedCount,
    requireApproval: invite.requireApproval,
    allowedEmailDomains: invite.allowedEmailDomains,
    managers,
    status: evaluateInviteStatus(invite),
    expiresAt: invite.expiresAt,
    revokedAt: invite.revokedAt,
    createdAt: invite.createdAt,
  };
}

export function registerUserRoutes(app: FastifyInstance, db: DbClient): void {
  app.get('/api/admin/users', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['admin']);
    if (!caller) return;

    const [allUsers, allRoles, allUserManagers, allInvites] = await Promise.all([
      db.select().from(users).orderBy(asc(users.createdAt)),
      db.select().from(userRoles),
      db
        .select({ userId: userManagers.userId, managerId: userManagers.managerId })
        .from(userManagers),
      db
        .select({
          id: registrationInvites.id,
          label: registrationInvites.label,
          code: registrationInvites.code,
        })
        .from(registrationInvites),
    ]);

    const rolesByUser = new Map<string, string[]>();
    for (const row of allRoles) {
      const list = rolesByUser.get(row.userId) ?? [];
      list.push(row.role);
      rolesByUser.set(row.userId, list);
    }

    const managerIdsByUser = new Map<string, string[]>();
    for (const edge of allUserManagers) {
      const list = managerIdsByUser.get(edge.userId) ?? [];
      list.push(edge.managerId);
      managerIdsByUser.set(edge.userId, list);
    }

    const inviteById = new Map(allInvites.map((inv) => [inv.id, inv]));
    const userNameById = new Map(allUsers.map((u) => [u.id, u.name]));
    const duplicateSignalsByUser = computeDuplicateSignals(allUsers);

    return reply.send({
      users: allUsers.map((u) => {
        const invite = u.inviteId ? inviteById.get(u.inviteId) : undefined;
        return {
          id: u.id,
          email: u.email,
          name: u.name,
          background: u.background,
          isActive: u.isActive,
          approvalStatus: u.approvalStatus,
          inviteId: u.inviteId,
          inviteLabel: invite?.label ?? null,
          inviteCode: invite?.code ?? null,
          managers: resolveManagerRefs(managerIdsByUser.get(u.id) ?? [], userNameById),
          registeredIp: u.registeredIp,
          duplicateSignals: duplicateSignalsByUser.get(u.id) ?? [],
          roles: rolesByUser.get(u.id) ?? [],
          createdAt: u.createdAt,
        };
      }),
    });
  });

  app.post('/api/admin/users', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['admin']);
    if (!caller) return;

    const parsed = CreateUserRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: 'Invalid user payload', details: parsed.error.flatten() });
    }

    const emailNormalized = normalizeEmail(parsed.data.email);
    const canonicalEmail = canonicalizeEmail(emailNormalized);
    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(or(eq(users.email, emailNormalized), eq(users.canonicalEmail, canonicalEmail)))
      .limit(1);

    if (existing.length > 0) {
      return reply.code(409).send({ error: 'A user with this email already exists' });
    }

    const mgrCheck = await validateManagerCandidates(db, parsed.data.managerIds);
    if (!mgrCheck.ok) {
      return reply.code(400).send({ error: mgrCheck.error });
    }

    const passwordHash = await hashPassword(parsed.data.password);
    const created = await db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(users)
        .values({
          email: emailNormalized,
          canonicalEmail,
          name: parsed.data.name.trim(),
          background: parsed.data.background.trim(),
          passwordHash,
          isActive: true,
          approvalStatus: 'approved',
        })
        .returning();

      if (!inserted) {
        throw new Error('Failed to create user');
      }

      const uniqueRoles = [...new Set(parsed.data.roles)];
      await tx
        .insert(userRoles)
        .values(uniqueRoles.map((role) => ({ userId: inserted.id, role })));

      if (mgrCheck.managers.length > 0) {
        await tx
          .insert(userManagers)
          .values(mgrCheck.managers.map((m) => ({ userId: inserted.id, managerId: m.id })))
          .onConflictDoNothing();
      }

      return {
        id: inserted.id,
        email: inserted.email,
        name: inserted.name,
        background: inserted.background,
        isActive: inserted.isActive,
        approvalStatus: inserted.approvalStatus,
        inviteId: inserted.inviteId,
        inviteLabel: null,
        inviteCode: null,
        managers: mgrCheck.managers,
        registeredIp: inserted.registeredIp,
        duplicateSignals: [],
        roles: uniqueRoles,
        createdAt: inserted.createdAt,
      };
    });

    return reply.code(201).send({ user: created });
  });

  app.post('/api/admin/users/bulk-manager', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['admin']);
    if (!caller) return;

    const parsed = BulkAssignManagerRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: 'Invalid bulk manager assignment payload', details: parsed.error.flatten() });
    }

    const mode = parsed.data.mode;
    const uniqueManagerIds = [...new Set(parsed.data.managerIds)];
    let validatedManagers: ManagerRef[] = [];

    if (mode === 'add' || mode === 'replace') {
      const mgrCheck = await validateManagerCandidates(db, uniqueManagerIds);
      if (!mgrCheck.ok) {
        return reply.code(400).send({ error: mgrCheck.error });
      }
      validatedManagers = mgrCheck.managers;
    } else if (uniqueManagerIds.length > 0) {
      const mgrRows = await db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(inArray(users.id, uniqueManagerIds));
      validatedManagers = mgrRows.sort((a, b) => a.name.localeCompare(b.name));
    }

    const targetConditions = [];
    if (parsed.data.inviteId) {
      targetConditions.push(eq(users.inviteId, parsed.data.inviteId));
    }
    if (parsed.data.userIds && parsed.data.userIds.length > 0) {
      targetConditions.push(inArray(users.id, parsed.data.userIds));
    }

    const targetUsers = await db
      .select({ id: users.id })
      .from(users)
      .where(and(...targetConditions));
    const targetUserIds = targetUsers.map((u) => u.id);

    if (targetUserIds.length === 0) {
      return reply.send({
        updatedCount: 0,
        mode,
        managers: validatedManagers,
      });
    }

    const updatedCount = await db.transaction(async (tx) => {
      if (mode === 'add') {
        const edges: Array<{ userId: string; managerId: string }> = [];
        for (const uid of targetUserIds) {
          for (const mid of uniqueManagerIds) {
            if (uid !== mid) {
              edges.push({ userId: uid, managerId: mid });
            }
          }
        }
        if (edges.length === 0) return 0;
        const inserted = await tx
          .insert(userManagers)
          .values(edges)
          .onConflictDoNothing()
          .returning({ userId: userManagers.userId });
        const touchedUsers = new Set(inserted.map((r) => r.userId));
        if (touchedUsers.size > 0) {
          await tx
            .update(users)
            .set({ updatedAt: new Date() })
            .where(inArray(users.id, [...touchedUsers]));
        }
        return touchedUsers.size;
      }

      if (mode === 'remove') {
        const deleted = await tx
          .delete(userManagers)
          .where(
            and(
              inArray(userManagers.userId, targetUserIds),
              inArray(userManagers.managerId, uniqueManagerIds),
            ),
          )
          .returning({ userId: userManagers.userId });
        const touchedUsers = new Set(deleted.map((r) => r.userId));
        if (touchedUsers.size > 0) {
          await tx
            .update(users)
            .set({ updatedAt: new Date() })
            .where(inArray(users.id, [...touchedUsers]));
        }
        return touchedUsers.size;
      }

      // mode === 'replace'
      await tx.delete(userManagers).where(inArray(userManagers.userId, targetUserIds));
      const edges: Array<{ userId: string; managerId: string }> = [];
      for (const uid of targetUserIds) {
        for (const mid of uniqueManagerIds) {
          if (uid !== mid) {
            edges.push({ userId: uid, managerId: mid });
          }
        }
      }
      if (edges.length > 0) {
        await tx.insert(userManagers).values(edges).onConflictDoNothing();
      }
      await tx
        .update(users)
        .set({ updatedAt: new Date() })
        .where(inArray(users.id, targetUserIds));
      return targetUserIds.length;
    });

    return reply.send({
      updatedCount,
      mode,
      managers: validatedManagers,
    });
  });

  app.post<{ Params: { id: string } }>('/api/admin/users/:id/approve', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['admin']);
    if (!caller) return;

    const userId = request.params.id;
    const [updated] = await db
      .update(users)
      .set({
        approvalStatus: 'approved',
        isActive: true,
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId))
      .returning();

    if (!updated) {
      return reply.code(404).send({ error: 'User not found' });
    }

    const roleRows = await db
      .select({ role: userRoles.role })
      .from(userRoles)
      .where(eq(userRoles.userId, userId));

    return reply.send({
      user: {
        id: updated.id,
        email: updated.email,
        name: updated.name,
        background: updated.background,
        isActive: updated.isActive,
        approvalStatus: updated.approvalStatus,
        roles: roleRows.map((r) => r.role),
        createdAt: updated.createdAt,
      },
    });
  });

  app.post<{ Params: { id: string } }>('/api/admin/users/:id/reject', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['admin']);
    if (!caller) return;

    const userId = request.params.id;
    const [updated] = await db
      .update(users)
      .set({
        approvalStatus: 'rejected',
        isActive: false,
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId))
      .returning();

    if (!updated) {
      return reply.code(404).send({ error: 'User not found' });
    }

    const roleRows = await db
      .select({ role: userRoles.role })
      .from(userRoles)
      .where(eq(userRoles.userId, userId));

    return reply.send({
      user: {
        id: updated.id,
        email: updated.email,
        name: updated.name,
        background: updated.background,
        isActive: updated.isActive,
        approvalStatus: updated.approvalStatus,
        roles: roleRows.map((r) => r.role),
        createdAt: updated.createdAt,
      },
    });
  });

  app.patch<{ Params: { id: string } }>('/api/admin/users/:id', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['admin']);
    if (!caller) return;

    const parsed = UpdateUserRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: 'Invalid user update payload', details: parsed.error.flatten() });
    }

    const userId = request.params.id;
    const [target] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!target) {
      return reply.code(404).send({ error: 'User not found' });
    }

    const nextName = parsed.data.name !== undefined ? parsed.data.name.trim() : target.name;
    const nextBackground =
      parsed.data.background !== undefined ? parsed.data.background.trim() : target.background;
    const nextApprovalStatus = parsed.data.approvalStatus ?? target.approvalStatus;
    const nextIsActive =
      parsed.data.isActive !== undefined
        ? parsed.data.isActive
        : parsed.data.approvalStatus === 'approved'
          ? true
          : parsed.data.approvalStatus === 'rejected'
            ? false
            : target.isActive;

    let nextManagers: ManagerRef[] | null = null;
    if (parsed.data.managerIds !== undefined) {
      const existingMgrRows = await db
        .select({ managerId: userManagers.managerId })
        .from(userManagers)
        .where(eq(userManagers.userId, userId));
      const mgrCheck = await validateManagerCandidates(db, parsed.data.managerIds, {
        excludeUserId: userId,
        existingManagerIds: new Set(existingMgrRows.map((r) => r.managerId)),
      });
      if (!mgrCheck.ok) {
        return reply.code(400).send({ error: mgrCheck.error });
      }
      nextManagers = mgrCheck.managers;
    }

    const updatedRoles = await db.transaction(async (tx) => {
      if (
        parsed.data.name !== undefined ||
        parsed.data.background !== undefined ||
        parsed.data.isActive !== undefined ||
        parsed.data.approvalStatus !== undefined ||
        parsed.data.managerIds !== undefined
      ) {
        await tx
          .update(users)
          .set({
            name: nextName,
            background: nextBackground,
            isActive: nextIsActive,
            approvalStatus: nextApprovalStatus,
            updatedAt: new Date(),
          })
          .where(eq(users.id, userId));
      }

      if (nextManagers !== null) {
        await tx.delete(userManagers).where(eq(userManagers.userId, userId));
        if (nextManagers.length > 0) {
          await tx
            .insert(userManagers)
            .values(nextManagers.map((m) => ({ userId, managerId: m.id })))
            .onConflictDoNothing();
        }
      }

      if (parsed.data.roles !== undefined) {
        const uniqueRoles = [...new Set(parsed.data.roles)];
        await tx.delete(userRoles).where(eq(userRoles.userId, userId));
        await tx.insert(userRoles).values(uniqueRoles.map((role) => ({ userId, role })));
        return uniqueRoles;
      }

      const existingRoles = await tx
        .select({ role: userRoles.role })
        .from(userRoles)
        .where(eq(userRoles.userId, userId));
      return existingRoles.map((r) => r.role);
    });

    const resolvedManagers =
      nextManagers ??
      (
        await db
          .select({ id: users.id, name: users.name })
          .from(userManagers)
          .innerJoin(users, eq(userManagers.managerId, users.id))
          .where(eq(userManagers.userId, userId))
          .orderBy(asc(users.name))
      );

    return reply.send({
      user: {
        id: target.id,
        email: target.email,
        name: nextName,
        background: nextBackground,
        isActive: nextIsActive,
        approvalStatus: nextApprovalStatus,
        managers: resolvedManagers,
        roles: updatedRoles,
        createdAt: target.createdAt,
      },
    });
  });

  app.patch<{ Params: { id: string } }>('/api/admin/users/:id/roles', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['admin']);
    if (!caller) return;

    const parsed = UpdateUserRolesRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: 'Invalid roles payload', details: parsed.error.flatten() });
    }

    const userId = request.params.id;
    const [target] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!target) {
      return reply.code(404).send({ error: 'User not found' });
    }

    let nextManagers: ManagerRef[] | null = null;
    if (parsed.data.managerIds !== undefined) {
      const existingMgrRows = await db
        .select({ managerId: userManagers.managerId })
        .from(userManagers)
        .where(eq(userManagers.userId, userId));
      const mgrCheck = await validateManagerCandidates(db, parsed.data.managerIds, {
        excludeUserId: userId,
        existingManagerIds: new Set(existingMgrRows.map((r) => r.managerId)),
      });
      if (!mgrCheck.ok) {
        return reply.code(400).send({ error: mgrCheck.error });
      }
      nextManagers = mgrCheck.managers;
    }

    const nextBackground =
      parsed.data.background !== undefined ? parsed.data.background.trim() : target.background;
    const nextIsActive = parsed.data.isActive ?? target.isActive;
    const uniqueRoles = [...new Set(parsed.data.roles)];
    await db.transaction(async (tx) => {
      if (
        parsed.data.isActive !== undefined ||
        parsed.data.background !== undefined ||
        parsed.data.managerIds !== undefined
      ) {
        await tx
          .update(users)
          .set({
            isActive: nextIsActive,
            background: nextBackground,
            updatedAt: new Date(),
          })
          .where(eq(users.id, userId));
      }
      if (nextManagers !== null) {
        await tx.delete(userManagers).where(eq(userManagers.userId, userId));
        if (nextManagers.length > 0) {
          await tx
            .insert(userManagers)
            .values(nextManagers.map((m) => ({ userId, managerId: m.id })))
            .onConflictDoNothing();
        }
      }
      await tx.delete(userRoles).where(eq(userRoles.userId, userId));
      await tx.insert(userRoles).values(uniqueRoles.map((role) => ({ userId, role })));
    });

    const resolvedManagers =
      nextManagers ??
      (
        await db
          .select({ id: users.id, name: users.name })
          .from(userManagers)
          .innerJoin(users, eq(userManagers.managerId, users.id))
          .where(eq(userManagers.userId, userId))
          .orderBy(asc(users.name))
      );

    return reply.send({
      user: {
        id: target.id,
        email: target.email,
        name: target.name,
        background: nextBackground,
        isActive: nextIsActive,
        approvalStatus: target.approvalStatus,
        managers: resolvedManagers,
        roles: uniqueRoles,
      },
    });
  });

  // ── Registration Invites (Single-Use & Cohort) ─────────────────────
  app.get('/api/admin/invites', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['admin']);
    if (!caller) return;

    const [rows, allInviteManagers, allUsers] = await Promise.all([
      db.select().from(registrationInvites).orderBy(desc(registrationInvites.createdAt)),
      db
        .select({
          inviteId: registrationInviteManagers.inviteId,
          managerId: registrationInviteManagers.managerId,
        })
        .from(registrationInviteManagers),
      db.select({ id: users.id, name: users.name }).from(users),
    ]);
    const userNameById = new Map(allUsers.map((u) => [u.id, u.name]));
    const managerIdsByInvite = new Map<string, string[]>();
    for (const edge of allInviteManagers) {
      const list = managerIdsByInvite.get(edge.inviteId) ?? [];
      list.push(edge.managerId);
      managerIdsByInvite.set(edge.inviteId, list);
    }

    return reply.send({
      invites: rows.map((row) =>
        serializeInvite(row, resolveManagerRefs(managerIdsByInvite.get(row.id) ?? [], userNameById)),
      ),
    });
  });

  app.post('/api/admin/invites', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['admin']);
    if (!caller) return;

    const parsed = CreateInviteRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: 'Invalid invite payload', details: parsed.error.flatten() });
    }

    const mgrCheck = await validateManagerCandidates(db, parsed.data.managerIds);
    if (!mgrCheck.ok) {
      return reply.code(400).send({ error: mgrCheck.error });
    }

    const uniqueRoles: InviteRole[] = [...new Set(parsed.data.roles)];
    const uniqueDomains = [...new Set(parsed.data.allowedEmailDomains)];
    // Smart defaults: cohort links (maxUses > 1) require admin approval by default;
    // single-use personal links (maxUses === 1) auto-approve by default unless toggled on.
    const requireApproval = parsed.data.requireApproval ?? parsed.data.maxUses > 1;
    const expiresAt =
      parsed.data.expiresInHours != null
        ? new Date(Date.now() + parsed.data.expiresInHours * 60 * 60 * 1000)
        : null;
    const createdBy = caller.isServiceToken ? null : caller.id;

    const created = await db.transaction(async (tx) => {
      const insertedRows: Array<typeof registrationInvites.$inferSelect> = [];
      for (let i = 0; i < parsed.data.count; i += 1) {
        const label =
          parsed.data.count > 1 ? `${parsed.data.label} #${i + 1}` : parsed.data.label;
        const [row] = await tx
          .insert(registrationInvites)
          .values({
            code: generateInviteCode(),
            label,
            roles: uniqueRoles,
            maxUses: parsed.data.maxUses,
            usedCount: 0,
            requireApproval,
            allowedEmailDomains: uniqueDomains,
            expiresAt,
            createdBy,
          })
          .returning();
        if (row) {
          insertedRows.push(row);
        }
      }

      if (mgrCheck.managers.length > 0 && insertedRows.length > 0) {
        const edges: Array<{ inviteId: string; managerId: string }> = [];
        for (const inv of insertedRows) {
          for (const mgr of mgrCheck.managers) {
            edges.push({ inviteId: inv.id, managerId: mgr.id });
          }
        }
        await tx.insert(registrationInviteManagers).values(edges).onConflictDoNothing();
      }

      return insertedRows;
    });

    return reply.code(201).send({
      invites: created.map((row) => serializeInvite(row, mgrCheck.managers)),
    });
  });

  app.post<{ Params: { id: string } }>('/api/admin/invites/:id/revoke', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['admin']);
    if (!caller) return;

    const [updated] = await db
      .update(registrationInvites)
      .set({ revokedAt: new Date() })
      .where(eq(registrationInvites.id, request.params.id))
      .returning();

    if (!updated) {
      return reply.code(404).send({ error: 'Invite not found' });
    }

    const inviteManagers = await db
      .select({ id: users.id, name: users.name })
      .from(registrationInviteManagers)
      .innerJoin(users, eq(registrationInviteManagers.managerId, users.id))
      .where(eq(registrationInviteManagers.inviteId, updated.id))
      .orderBy(asc(users.name));

    return reply.send({ invite: serializeInvite(updated, inviteManagers) });
  });
}

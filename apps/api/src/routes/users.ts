import {
  CreateInviteRequestSchema,
  CreateUserRequestSchema,
  UpdateUserRequestSchema,
  UpdateUserRolesRequestSchema,
  type InviteRole,
} from '@dring/shared';
import { asc, desc, eq, or } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { DbClient } from '../db/index.js';
import { registrationInvites, userRoles, users } from '../db/schema.js';
import { requireAnyRole } from '../plugins/auth.js';
import { hashPassword } from '../services/password.js';
import {
  canonicalizeEmail,
  computeDuplicateSignals,
  evaluateInviteStatus,
  generateInviteCode,
  normalizeEmail,
} from '../services/registration.js';

function serializeInvite(invite: typeof registrationInvites.$inferSelect) {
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

    const [allUsers, allRoles, allInvites] = await Promise.all([
      db.select().from(users).orderBy(asc(users.createdAt)),
      db.select().from(userRoles),
      db.select({ id: registrationInvites.id, label: registrationInvites.label, code: registrationInvites.code }).from(registrationInvites),
    ]);

    const rolesByUser = new Map<string, string[]>();
    for (const row of allRoles) {
      const list = rolesByUser.get(row.userId) ?? [];
      list.push(row.role);
      rolesByUser.set(row.userId, list);
    }

    const inviteById = new Map(allInvites.map((inv) => [inv.id, inv]));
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
        registeredIp: inserted.registeredIp,
        duplicateSignals: [],
        roles: uniqueRoles,
        createdAt: inserted.createdAt,
      };
    });

    return reply.code(201).send({ user: created });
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

    const updatedRoles = await db.transaction(async (tx) => {
      if (
        parsed.data.name !== undefined ||
        parsed.data.background !== undefined ||
        parsed.data.isActive !== undefined ||
        parsed.data.approvalStatus !== undefined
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

    return reply.send({
      user: {
        id: target.id,
        email: target.email,
        name: nextName,
        background: nextBackground,
        isActive: nextIsActive,
        approvalStatus: nextApprovalStatus,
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

    const nextBackground =
      parsed.data.background !== undefined ? parsed.data.background.trim() : target.background;
    const nextIsActive = parsed.data.isActive ?? target.isActive;
    const uniqueRoles = [...new Set(parsed.data.roles)];
    await db.transaction(async (tx) => {
      if (parsed.data.isActive !== undefined || parsed.data.background !== undefined) {
        await tx
          .update(users)
          .set({
            isActive: nextIsActive,
            background: nextBackground,
            updatedAt: new Date(),
          })
          .where(eq(users.id, userId));
      }
      await tx.delete(userRoles).where(eq(userRoles.userId, userId));
      await tx.insert(userRoles).values(uniqueRoles.map((role) => ({ userId, role })));
    });

    return reply.send({
      user: {
        id: target.id,
        email: target.email,
        name: target.name,
        background: nextBackground,
        isActive: nextIsActive,
        approvalStatus: target.approvalStatus,
        roles: uniqueRoles,
      },
    });
  });

  // ── Registration Invites (Single-Use & Cohort) ─────────────────────
  app.get('/api/admin/invites', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['admin']);
    if (!caller) return;

    const rows = await db
      .select()
      .from(registrationInvites)
      .orderBy(desc(registrationInvites.createdAt));

    return reply.send({
      invites: rows.map(serializeInvite),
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
      return insertedRows;
    });

    return reply.code(201).send({
      invites: created.map(serializeInvite),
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

    return reply.send({ invite: serializeInvite(updated) });
  });
}

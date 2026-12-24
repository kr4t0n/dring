import {
  CreateUserRequestSchema,
  UpdateUserRequestSchema,
  UpdateUserRolesRequestSchema,
} from '@dring/shared';
import { asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { DbClient } from '../db/index.js';
import { userRoles, users } from '../db/schema.js';
import { requireAnyRole } from '../plugins/auth.js';
import { hashPassword } from '../services/password.js';

export function registerUserRoutes(app: FastifyInstance, db: DbClient): void {
  app.get('/api/admin/users', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['admin']);
    if (!caller) return;

    const allUsers = await db.select().from(users).orderBy(asc(users.createdAt));
    const allRoles = await db.select().from(userRoles);

    const rolesByUser = new Map<string, string[]>();
    for (const row of allRoles) {
      const list = rolesByUser.get(row.userId) ?? [];
      list.push(row.role);
      rolesByUser.set(row.userId, list);
    }

    return reply.send({
      users: allUsers.map((u) => ({
        id: u.id,
        email: u.email,
        name: u.name,
        background: u.background,
        isActive: u.isActive,
        roles: rolesByUser.get(u.id) ?? [],
        createdAt: u.createdAt,
      })),
    });
  });

  app.post('/api/admin/users', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['admin']);
    if (!caller) return;

    const parsed = CreateUserRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid user payload', details: parsed.error.flatten() });
    }

    const emailNormalized = parsed.data.email.trim().toLowerCase();
    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, emailNormalized))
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
          name: parsed.data.name.trim(),
          background: parsed.data.background.trim(),
          passwordHash,
          isActive: true,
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
        roles: uniqueRoles,
        createdAt: inserted.createdAt,
      };
    });

    return reply.code(201).send({ user: created });
  });

  app.patch<{ Params: { id: string } }>('/api/admin/users/:id', async (request, reply) => {
    const caller = requireAnyRole(request, reply, ['admin']);
    if (!caller) return;

    const parsed = UpdateUserRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid user update payload', details: parsed.error.flatten() });
    }

    const userId = request.params.id;
    const [target] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!target) {
      return reply.code(404).send({ error: 'User not found' });
    }

    const nextName = parsed.data.name !== undefined ? parsed.data.name.trim() : target.name;
    const nextBackground =
      parsed.data.background !== undefined ? parsed.data.background.trim() : target.background;
    const nextIsActive = parsed.data.isActive ?? target.isActive;

    const updatedRoles = await db.transaction(async (tx) => {
      if (
        parsed.data.name !== undefined ||
        parsed.data.background !== undefined ||
        parsed.data.isActive !== undefined
      ) {
        await tx
          .update(users)
          .set({
            name: nextName,
            background: nextBackground,
            isActive: nextIsActive,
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
      return reply.code(400).send({ error: 'Invalid roles payload', details: parsed.error.flatten() });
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
        roles: uniqueRoles,
      },
    });
  });
}

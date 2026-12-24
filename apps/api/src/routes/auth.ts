import { LoginRequestSchema } from '@dring/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { AppConfig } from '../config.js';
import type { DbClient } from '../db/index.js';
import { userRoles, users } from '../db/schema.js';
import { requireAuth } from '../plugins/auth.js';
import { verifyPassword } from '../services/password.js';

export function registerAuthRoutes(
  app: FastifyInstance,
  config: AppConfig,
  db: DbClient,
): void {
  app.post('/api/auth/login', async (request, reply) => {
    const parsed = LoginRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid credentials payload', details: parsed.error.flatten() });
    }

    const emailNormalized = parsed.data.email.trim().toLowerCase();
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.email, emailNormalized))
      .limit(1);

    if (!user || !user.isActive) {
      return reply.code(401).send({ error: 'Invalid email or password' });
    }

    const valid = await verifyPassword(parsed.data.password, user.passwordHash);
    if (!valid) {
      return reply.code(401).send({ error: 'Invalid email or password' });
    }

    const roles = (
      await db.select().from(userRoles).where(eq(userRoles.userId, user.id))
    ).map((r) => r.role);

    const token = app.jwt.sign({ sub: user.id }, { expiresIn: '7d' });

    reply.setCookie(config.SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: config.COOKIE_SAME_SITE,
      secure: config.COOKIE_SECURE,
      path: '/',
      maxAge: 60 * 60 * 24 * 7,
    });

    return reply.send({
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        background: user.background,
        roles,
      },
    });
  });

  app.post('/api/auth/logout', async (_request, reply) => {
    reply.clearCookie(config.SESSION_COOKIE_NAME, {
      path: '/',
      sameSite: config.COOKIE_SAME_SITE,
      secure: config.COOKIE_SECURE,
    });
    return reply.send({ ok: true });
  });

  app.get('/api/auth/me', async (request, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return;
    return reply.send({ user });
  });
}

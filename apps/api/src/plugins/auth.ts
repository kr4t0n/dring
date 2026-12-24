import { createHash, timingSafeEqual } from 'node:crypto';
import type { UserRole } from '@dring/shared';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AppConfig } from '../config.js';
import type { DbClient } from '../db/index.js';
import { userRoles, users } from '../db/schema.js';

export const SERVICE_TOKEN_USER_ID = 'service:admin-api-token';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  background: string;
  roles: UserRole[];
  isServiceToken?: boolean;
}

export function verifyAdminApiToken(
  provided: string | undefined,
  expected: string | undefined,
): boolean {
  if (!provided || !expected) return false;
  const providedDigest = createHash('sha256').update(provided).digest();
  const expectedDigest = createHash('sha256').update(expected).digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}

declare module 'fastify' {
  interface FastifyRequest {
    authUser: AuthUser | null;
  }
}

export async function getUserWithRoles(db: DbClient, userId: string): Promise<AuthUser | null> {
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user || !user.isActive || user.approvalStatus !== 'approved') {
    return null;
  }
  const roleRows = await db.select().from(userRoles).where(eq(userRoles.userId, user.id));
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    background: user.background,
    roles: roleRows.map((r) => r.role),
  };
}

export async function registerAuthPlugin(
  app: FastifyInstance,
  config: AppConfig,
  db: DbClient,
): Promise<void> {
  await app.register(cookie);
  await app.register(jwt, {
    secret: config.JWT_SECRET,
    cookie: {
      cookieName: config.SESSION_COOKIE_NAME,
      signed: false,
    },
  });

  app.decorateRequest('authUser', null);

  app.addHook('preHandler', async (request) => {
    const rawApiKeyHeader = request.headers['x-api-key'];
    const apiKeyHeader =
      typeof rawApiKeyHeader === 'string' ? rawApiKeyHeader.trim() : undefined;
    const bearerToken = request.headers.authorization?.startsWith('Bearer ')
      ? request.headers.authorization.slice('Bearer '.length).trim()
      : undefined;

    // Optional static admin service token via X-API-Key or Authorization: Bearer.
    // Deliberately scoped to ['admin', 'viewer'] (never annotator/reviewer) so
    // automation can ingest data, manage users/matches, and read analytics without
    // polluting human evaluation records.
    if (
      config.ADMIN_API_TOKEN &&
      (verifyAdminApiToken(apiKeyHeader, config.ADMIN_API_TOKEN) ||
        verifyAdminApiToken(bearerToken, config.ADMIN_API_TOKEN))
    ) {
      request.authUser = {
        id: SERVICE_TOKEN_USER_ID,
        email: config.ADMIN_EMAIL ?? 'api-token@dring.local',
        name: 'API Token (Admin)',
        background: '',
        roles: ['admin', 'viewer'],
        isServiceToken: true,
      };
      return;
    }

    const token = request.cookies[config.SESSION_COOKIE_NAME] ?? bearerToken;

    if (!token) {
      request.authUser = null;
      return;
    }

    try {
      const payload = app.jwt.verify<{ sub: string }>(token);
      request.authUser = await getUserWithRoles(db, payload.sub);
    } catch {
      request.authUser = null;
    }
  });
}

export function requireAuth(request: FastifyRequest, reply: FastifyReply): AuthUser | null {
  if (!request.authUser) {
    void reply.code(401).send({ error: 'Authentication required' });
    return null;
  }
  return request.authUser;
}

export function requireAnyRole(
  request: FastifyRequest,
  reply: FastifyReply,
  allowedRoles: readonly UserRole[],
): AuthUser | null {
  const user = requireAuth(request, reply);
  if (!user) {
    return null;
  }
  const hasRole = user.roles.some((r) => allowedRoles.includes(r));
  if (!hasRole) {
    void reply.code(403).send({
      error: `Insufficient permissions. Required one of: ${allowedRoles.join(', ')}`,
    });
    return null;
  }
  return user;
}

import {
  INVITE_GRANTABLE_ROLES,
  LoginRequestSchema,
  RegisterRequestSchema,
  type InviteRole,
} from '@dring/shared';
import { and, asc, eq, gt, isNull, or, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { AppConfig } from '../config.js';
import type { DbClient } from '../db/index.js';
import {
  registrationInviteManagers,
  registrationInvites,
  tasks,
  userManagers,
  userRoles,
  users,
} from '../db/schema.js';
import { requireAuth } from '../plugins/auth.js';
import { hashPassword, verifyPassword } from '../services/password.js';
import {
  SlidingWindowRateLimiter,
  canonicalizeEmail,
  evaluateInviteStatus,
  extractEmailDomain,
  isDisposableEmail,
  normalizeEmail,
  normalizeInviteCode,
} from '../services/registration.js';

const GRANTABLE_ROLE_SET = new Set<string>(INVITE_GRANTABLE_ROLES);

class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    public readonly code?: string,
  ) {
    super(message);
  }
}

function isPgUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { code?: unknown; cause?: { code?: unknown } };
  return candidate.code === '23505' || candidate.cause?.code === '23505';
}

function inviteRejectionMessage(status: 'revoked' | 'expired' | 'exhausted'): {
  statusCode: number;
  message: string;
  code: string;
} {
  switch (status) {
    case 'revoked':
      return {
        statusCode: 410,
        message: 'This invite code has been revoked by an administrator.',
        code: 'INVITE_REVOKED',
      };
    case 'expired':
      return {
        statusCode: 410,
        message: 'This invite code has expired.',
        code: 'INVITE_EXPIRED',
      };
    case 'exhausted':
      return {
        statusCode: 409,
        message: 'This invite code has reached its maximum number of uses.',
        code: 'INVITE_EXHAUSTED',
      };
  }
}

export function registerAuthRoutes(
  app: FastifyInstance,
  config: AppConfig,
  db: DbClient,
  options?: { enableRateLimit?: boolean },
): void {
  const enableRateLimit = options?.enableRateLimit ?? config.NODE_ENV !== 'test';
  const loginLimiter = new SlidingWindowRateLimiter(
    config.LOGIN_RATE_LIMIT_MAX,
    15 * 60 * 1000,
    enableRateLimit,
  );
  const registerLimiter = new SlidingWindowRateLimiter(
    config.REGISTER_RATE_LIMIT_MAX,
    60 * 60 * 1000,
    enableRateLimit,
  );
  const inviteCheckLimiter = new SlidingWindowRateLimiter(
    40,
    15 * 60 * 1000,
    enableRateLimit,
  );
  const domainsLimiter = new SlidingWindowRateLimiter(
    120,
    15 * 60 * 1000,
    enableRateLimit,
  );

  app.get('/api/auth/domains', async (request, reply) => {
    const rateCheck = domainsLimiter.check(request.ip || 'unknown');
    if (!rateCheck.allowed) {
      reply.header('Retry-After', String(rateCheck.retryAfterSec));
      return reply.code(429).send({
        error: 'Too many requests. Please try again shortly.',
        code: 'RATE_LIMITED',
      });
    }

    const rows = await db
      .selectDistinct({ domain: tasks.domain })
      .from(tasks)
      .orderBy(asc(tasks.domain));
    const domains = rows
      .map((r) => r.domain.trim())
      .filter((d) => d.length > 0);
    return reply.send({ domains });
  });

  app.post('/api/auth/login', async (request, reply) => {
    const rateCheck = loginLimiter.check(request.ip || 'unknown');
    if (!rateCheck.allowed) {
      reply.header('Retry-After', String(rateCheck.retryAfterSec));
      return reply.code(429).send({
        error: 'Too many sign-in attempts. Please wait a few minutes and try again.',
        code: 'RATE_LIMITED',
      });
    }

    const parsed = LoginRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: 'Invalid credentials payload', details: parsed.error.flatten() });
    }

    const emailNormalized = normalizeEmail(parsed.data.email);
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.email, emailNormalized))
      .limit(1);

    if (!user) {
      return reply.code(401).send({ error: 'Invalid email or password' });
    }

    const valid = await verifyPassword(parsed.data.password, user.passwordHash);
    if (!valid) {
      return reply.code(401).send({ error: 'Invalid email or password' });
    }

    if (user.approvalStatus === 'pending') {
      return reply.code(403).send({
        error: 'Your account is pending administrator approval.',
        code: 'ACCOUNT_PENDING',
      });
    }
    if (user.approvalStatus === 'rejected') {
      return reply.code(403).send({
        error: 'Your registration request was not approved.',
        code: 'ACCOUNT_REJECTED',
      });
    }
    if (!user.isActive) {
      return reply.code(403).send({
        error: 'Your account has been disabled by an administrator.',
        code: 'ACCOUNT_DISABLED',
      });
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

  app.get<{ Params: { code: string } }>('/api/auth/invites/:code', async (request, reply) => {
    const rateCheck = inviteCheckLimiter.check(request.ip || 'unknown');
    if (!rateCheck.allowed) {
      reply.header('Retry-After', String(rateCheck.retryAfterSec));
      return reply.code(429).send({
        error: 'Too many invite lookups. Please try again shortly.',
        code: 'RATE_LIMITED',
      });
    }

    const normalizedCode = normalizeInviteCode(request.params.code);
    if (normalizedCode.length < 4 || normalizedCode.length > 64) {
      return reply.send({ valid: false, reason: 'invalid' as const });
    }

    const [invite] = await db
      .select()
      .from(registrationInvites)
      .where(eq(registrationInvites.code, normalizedCode))
      .limit(1);

    if (!invite) {
      return reply.send({ valid: false, reason: 'invalid' as const });
    }

    const status = evaluateInviteStatus(invite);
    if (status !== 'active') {
      return reply.send({ valid: false, reason: status });
    }

    const grantedRoles = invite.roles.filter((r): r is InviteRole => GRANTABLE_ROLE_SET.has(r));

    return reply.send({
      valid: true,
      invite: {
        code: invite.code,
        label: invite.label,
        mode: invite.maxUses === 1 ? ('single_use' as const) : ('cohort' as const),
        requireApproval: invite.requireApproval,
        allowedEmailDomains: invite.allowedEmailDomains,
        roles: grantedRoles.length > 0 ? grantedRoles : (['annotator'] as InviteRole[]),
        expiresAt: invite.expiresAt,
      },
    });
  });

  app.post('/api/auth/register', async (request, reply) => {
    const clientIp = request.ip || 'unknown';
    const rateCheck = registerLimiter.check(clientIp);
    if (!rateCheck.allowed) {
      reply.header('Retry-After', String(rateCheck.retryAfterSec));
      return reply.code(429).send({
        error: 'Too many registration attempts from this network. Please try again later.',
        code: 'RATE_LIMITED',
      });
    }

    const parsed = RegisterRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'Please check your registration details (domain background is required).',
        details: parsed.error.flatten(),
      });
    }

    // Silent honeypot defense against automated form-filling bots
    if (parsed.data.website && parsed.data.website.trim().length > 0) {
      return reply.code(400).send({ error: 'Registration rejected' });
    }

    const emailNormalized = normalizeEmail(parsed.data.email);
    const canonicalEmail = canonicalizeEmail(emailNormalized);
    const emailDomain = extractEmailDomain(emailNormalized);

    if (isDisposableEmail(emailNormalized)) {
      return reply.code(400).send({
        error: 'Disposable email addresses are not permitted. Please use a permanent email address.',
        code: 'DISPOSABLE_EMAIL',
      });
    }

    const normalizedCode = normalizeInviteCode(parsed.data.inviteCode);
    const [preInvite] = await db
      .select()
      .from(registrationInvites)
      .where(eq(registrationInvites.code, normalizedCode))
      .limit(1);

    if (!preInvite) {
      return reply.code(404).send({
        error: 'Invalid invite code. Please check the link or ask your coordinator.',
        code: 'INVITE_INVALID',
      });
    }

    const preStatus = evaluateInviteStatus(preInvite);
    if (preStatus !== 'active') {
      const rej = inviteRejectionMessage(preStatus);
      return reply.code(rej.statusCode).send({ error: rej.message, code: rej.code });
    }

    if (
      preInvite.allowedEmailDomains.length > 0 &&
      !preInvite.allowedEmailDomains.includes(emailDomain)
    ) {
      return reply.code(403).send({
        error: `This invite requires an email address from: ${preInvite.allowedEmailDomains.join(', ')}`,
        code: 'EMAIL_DOMAIN_RESTRICTED',
      });
    }

    const existingPre = await db
      .select({ id: users.id })
      .from(users)
      .where(or(eq(users.email, emailNormalized), eq(users.canonicalEmail, canonicalEmail)))
      .limit(1);

    if (existingPre.length > 0) {
      return reply.code(409).send({
        error: 'An account with this email address already exists.',
        code: 'EMAIL_EXISTS',
      });
    }

    // Hash password outside the DB transaction so we don't hold locks during scrypt
    const passwordHash = await hashPassword(parsed.data.password);
    const now = new Date();

    try {
      const created = await db.transaction(async (tx) => {
        const duplicate = await tx
          .select({ id: users.id })
          .from(users)
          .where(or(eq(users.email, emailNormalized), eq(users.canonicalEmail, canonicalEmail)))
          .limit(1);

        if (duplicate.length > 0) {
          throw new HttpError(409, 'An account with this email address already exists.', 'EMAIL_EXISTS');
        }

        // Atomically consume an invite slot inside the transaction
        const [claimedInvite] = await tx
          .update(registrationInvites)
          .set({ usedCount: sql`${registrationInvites.usedCount} + 1` })
          .where(
            and(
              eq(registrationInvites.id, preInvite.id),
              isNull(registrationInvites.revokedAt),
              sql`${registrationInvites.usedCount} < ${registrationInvites.maxUses}`,
              or(isNull(registrationInvites.expiresAt), gt(registrationInvites.expiresAt, now)),
            ),
          )
          .returning();

        if (!claimedInvite) {
          const [latest] = await tx
            .select()
            .from(registrationInvites)
            .where(eq(registrationInvites.id, preInvite.id))
            .limit(1);
          const status = latest ? evaluateInviteStatus(latest, now) : 'revoked';
          if (status === 'active') {
            throw new HttpError(409, 'Invite code could not be claimed. Please retry.', 'INVITE_EXHAUSTED');
          }
          const rej = inviteRejectionMessage(status);
          throw new HttpError(rej.statusCode, rej.message, rej.code);
        }

        const safeRoles = [
          ...new Set(
            claimedInvite.roles.filter((r): r is InviteRole => GRANTABLE_ROLE_SET.has(r)),
          ),
        ];
        const grantedRoles: InviteRole[] = safeRoles.length > 0 ? safeRoles : ['annotator'];
        const approvalStatus = claimedInvite.requireApproval ? 'pending' : 'approved';

        const [inserted] = await tx
          .insert(users)
          .values({
            email: emailNormalized,
            canonicalEmail,
            name: parsed.data.name.trim(),
            background: parsed.data.background.trim(),
            passwordHash,
            isActive: !claimedInvite.requireApproval,
            approvalStatus,
            inviteId: claimedInvite.id,
            registeredIp: request.ip ? request.ip.slice(0, 128) : null,
            registeredDeviceId: parsed.data.deviceId ?? null,
          })
          .returning();

        if (!inserted) {
          throw new Error('Failed to create user');
        }

        await tx
          .insert(userRoles)
          .values(grantedRoles.map((role) => ({ userId: inserted.id, role })));

        const inviteManagers = await tx
          .select({ managerId: registrationInviteManagers.managerId })
          .from(registrationInviteManagers)
          .where(eq(registrationInviteManagers.inviteId, claimedInvite.id));

        const inheritedManagerIds = inviteManagers
          .map((row) => row.managerId)
          .filter((mgrId) => mgrId !== inserted.id);
        if (inheritedManagerIds.length > 0) {
          await tx
            .insert(userManagers)
            .values(inheritedManagerIds.map((managerId) => ({ userId: inserted.id, managerId })))
            .onConflictDoNothing();
        }

        return {
          status: approvalStatus,
          user: {
            id: inserted.id,
            email: inserted.email,
            name: inserted.name,
            background: inserted.background,
            roles: grantedRoles,
          },
        };
      });

      if (created.status === 'approved') {
        const token = app.jwt.sign({ sub: created.user.id }, { expiresIn: '7d' });
        reply.setCookie(config.SESSION_COOKIE_NAME, token, {
          httpOnly: true,
          sameSite: config.COOKIE_SAME_SITE,
          secure: config.COOKIE_SECURE,
          path: '/',
          maxAge: 60 * 60 * 24 * 7,
        });
      }

      return reply.code(201).send(created);
    } catch (err) {
      if (err instanceof HttpError) {
        return reply.code(err.statusCode).send({ error: err.message, code: err.code });
      }
      if (isPgUniqueViolation(err)) {
        return reply.code(409).send({
          error: 'An account with this email address already exists.',
          code: 'EMAIL_EXISTS',
        });
      }
      throw err;
    }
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

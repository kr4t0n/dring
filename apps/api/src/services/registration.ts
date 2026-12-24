import { randomBytes } from 'node:crypto';

const INVITE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

const DISPOSABLE_EMAIL_DOMAINS = new Set<string>([
  '10minutemail.com',
  '10minutemail.net',
  '10minmail.com',
  '027168.com',
  'bccto.me',
  'burnermail.io',
  'chacuo.net',
  'discard.email',
  'dispostable.com',
  'emailondeck.com',
  'fakeinbox.com',
  'getairmail.com',
  'getnada.com',
  'guerrillamail.biz',
  'guerrillamail.com',
  'guerrillamail.de',
  'guerrillamail.net',
  'guerrillamail.org',
  'guerrillamailblock.com',
  'harakirimail.com',
  'inboxbear.com',
  'linshi-email.com',
  'mailcatch.com',
  'maildrop.cc',
  'mailinator.com',
  'mailnesia.com',
  'mintemail.com',
  'mohmal.com',
  'mytemp.email',
  'sharklasers.com',
  'spam4.me',
  'temp-mail.io',
  'temp-mail.org',
  'tempail.com',
  'tempmail.com',
  'tempmail.net',
  'tempmailo.com',
  'throwawaymail.com',
  'tmpmail.net',
  'tmpmail.org',
  'trashmail.com',
  'trashmail.me',
  'yopmail.com',
  'yopmail.fr',
  'yopmail.net',
]);

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function extractEmailDomain(raw: string): string {
  const normalized = normalizeEmail(raw);
  const atIdx = normalized.lastIndexOf('@');
  return atIdx >= 0 ? normalized.slice(atIdx + 1) : '';
}

/**
 * Canonicalizes an email address to prevent trivial multi-registration aliases:
 * - Lowercases and trims whitespace.
 * - Normalizes `googlemail.com` -> `gmail.com`.
 * - Strips `+tag` sub-addressing across providers (`alice+1@domain.com` -> `alice@domain.com`).
 * - Strips dots in Gmail local parts (`a.l.i.c.e@gmail.com` -> `alice@gmail.com`).
 */
export function canonicalizeEmail(raw: string): string {
  const normalized = normalizeEmail(raw);
  const atIdx = normalized.lastIndexOf('@');
  if (atIdx <= 0) return normalized;

  const rawLocal = normalized.slice(0, atIdx);
  const rawDomain = normalized.slice(atIdx + 1);
  const domain = rawDomain === 'googlemail.com' ? 'gmail.com' : rawDomain;

  const plusIdx = rawLocal.indexOf('+');
  const baseLocal = plusIdx >= 0 ? rawLocal.slice(0, plusIdx) : rawLocal;
  const canonicalLocal = domain === 'gmail.com' ? baseLocal.replaceAll('.', '') : baseLocal;

  return `${canonicalLocal}@${domain}`;
}

export function isDisposableEmail(raw: string): boolean {
  const domain = extractEmailDomain(raw);
  if (!domain) return false;
  if (DISPOSABLE_EMAIL_DOMAINS.has(domain)) return true;

  // Also check parent domain for wildcard subdomains (e.g. sub.yopmail.com)
  const parts = domain.split('.');
  for (let i = 1; i < parts.length - 1; i += 1) {
    const parent = parts.slice(i).join('.');
    if (DISPOSABLE_EMAIL_DOMAINS.has(parent)) {
      return true;
    }
  }
  return false;
}

export function normalizeInviteCode(raw: string): string {
  return raw.trim().replace(/\s+/g, '').toUpperCase();
}

export function generateInviteCode(): string {
  const bytes = randomBytes(8);
  let chars = '';
  for (let i = 0; i < 8; i += 1) {
    chars += INVITE_ALPHABET[bytes[i]! % INVITE_ALPHABET.length]!;
  }
  return `DRING-${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
}

export type InviteStatus = 'active' | 'exhausted' | 'expired' | 'revoked';

export function evaluateInviteStatus(
  invite: {
    revokedAt: Date | null;
    expiresAt: Date | null;
    usedCount: number;
    maxUses: number;
  },
  now: Date = new Date(),
): InviteStatus {
  if (invite.revokedAt) return 'revoked';
  if (invite.expiresAt && invite.expiresAt.getTime() <= now.getTime()) return 'expired';
  if (invite.usedCount >= invite.maxUses) return 'exhausted';
  return 'active';
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSec: number;
  remaining: number;
}

export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, number[]>();
  private opsSincePrune = 0;

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number,
    private readonly enabled: boolean = true,
  ) {}

  check(key: string, nowMs: number = Date.now()): RateLimitResult {
    if (!this.enabled) {
      return { allowed: true, retryAfterSec: 0, remaining: this.maxRequests };
    }

    const cutoff = nowMs - this.windowMs;
    const existing = this.buckets.get(key) ?? [];
    const active = existing.filter((ts) => ts > cutoff);

    if (active.length >= this.maxRequests) {
      this.buckets.set(key, active);
      const oldest = active[0] ?? nowMs;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - nowMs) / 1000));
      return { allowed: false, retryAfterSec, remaining: 0 };
    }

    active.push(nowMs);
    this.buckets.set(key, active);

    this.opsSincePrune += 1;
    if (this.opsSincePrune >= 200) {
      this.opsSincePrune = 0;
      for (const [bucketKey, timestamps] of this.buckets.entries()) {
        const kept = timestamps.filter((ts) => ts > cutoff);
        if (kept.length === 0) {
          this.buckets.delete(bucketKey);
        } else {
          this.buckets.set(bucketKey, kept);
        }
      }
    }

    return {
      allowed: true,
      retryAfterSec: 0,
      remaining: Math.max(0, this.maxRequests - active.length),
    };
  }

  reset(): void {
    this.buckets.clear();
  }
}

export interface DuplicateSignal {
  kind: 'same_ip' | 'same_device';
  matchedUserId: string;
  matchedName: string;
  matchedEmail: string;
}

export interface DuplicateSignalUserInput {
  id: string;
  name: string;
  email: string;
  registeredIp: string | null;
  registeredDeviceId: string | null;
}

/**
 * Flags accounts sharing a registration IP or browser device token so admins can
 * spot potential multi-account signups during approval without hard-blocking NAT/campus users.
 */
export function computeDuplicateSignals(
  rows: readonly DuplicateSignalUserInput[],
): Map<string, DuplicateSignal[]> {
  const byIp = new Map<string, DuplicateSignalUserInput[]>();
  const byDevice = new Map<string, DuplicateSignalUserInput[]>();

  for (const row of rows) {
    const ip = row.registeredIp?.trim();
    if (ip) {
      const list = byIp.get(ip) ?? [];
      list.push(row);
      byIp.set(ip, list);
    }
    const device = row.registeredDeviceId?.trim();
    if (device) {
      const list = byDevice.get(device) ?? [];
      list.push(row);
      byDevice.set(device, list);
    }
  }

  const signalsByUser = new Map<string, DuplicateSignal[]>();
  for (const row of rows) {
    const signals: DuplicateSignal[] = [];

    const device = row.registeredDeviceId?.trim();
    if (device) {
      for (const peer of byDevice.get(device) ?? []) {
        if (peer.id !== row.id) {
          signals.push({
            kind: 'same_device',
            matchedUserId: peer.id,
            matchedName: peer.name,
            matchedEmail: peer.email,
          });
        }
      }
    }

    const ip = row.registeredIp?.trim();
    if (ip) {
      for (const peer of byIp.get(ip) ?? []) {
        if (peer.id !== row.id) {
          signals.push({
            kind: 'same_ip',
            matchedUserId: peer.id,
            matchedName: peer.name,
            matchedEmail: peer.email,
          });
        }
      }
    }

    signalsByUser.set(row.id, signals);
  }

  return signalsByUser;
}

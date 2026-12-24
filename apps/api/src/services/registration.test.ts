import { describe, expect, it } from 'vitest';
import {
  SlidingWindowRateLimiter,
  canonicalizeEmail,
  computeDuplicateSignals,
  evaluateInviteStatus,
  generateInviteCode,
  isDisposableEmail,
  normalizeInviteCode,
} from './registration.js';

describe('registration anti-abuse helpers', () => {
  it('canonicalizes Gmail dots, googlemail, and +alias tags across providers', () => {
    expect(canonicalizeEmail('  A.Lice+test1@Gmail.com ')).toBe('alice@gmail.com');
    expect(canonicalizeEmail('a.l.i.c.e+promo@googlemail.com')).toBe('alice@gmail.com');
    expect(canonicalizeEmail('Bob.Smith+tag2@company.org')).toBe('bob.smith@company.org');
    expect(canonicalizeEmail('jane@dring.local')).toBe('jane@dring.local');
  });

  it('detects common disposable email domains and subdomains', () => {
    expect(isDisposableEmail('anon@mailinator.com')).toBe(true);
    expect(isDisposableEmail('anon@sub.yopmail.com')).toBe(true);
    expect(isDisposableEmail('anon@10minutemail.com')).toBe(true);
    expect(isDisposableEmail('annotator@gmail.com')).toBe(false);
    expect(isDisposableEmail('annotator@docmesh.tech')).toBe(false);
  });

  it('generates and normalizes readable invite codes', () => {
    const code = generateInviteCode();
    expect(code).toMatch(/^DRING-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
    expect(normalizeInviteCode('  dring-ab23-cd45 ')).toBe('DRING-AB23-CD45');
  });

  it('evaluates invite statuses with clear precedence', () => {
    const now = new Date('2026-12-24T12:00:00Z');
    expect(
      evaluateInviteStatus(
        { revokedAt: new Date('2026-12-24T11:00:00Z'), expiresAt: null, usedCount: 0, maxUses: 5 },
        now,
      ),
    ).toBe('revoked');
    expect(
      evaluateInviteStatus(
        { revokedAt: null, expiresAt: new Date('2026-12-24T11:59:59Z'), usedCount: 0, maxUses: 5 },
        now,
      ),
    ).toBe('expired');
    expect(
      evaluateInviteStatus(
        { revokedAt: null, expiresAt: new Date('2026-12-25T12:00:00Z'), usedCount: 5, maxUses: 5 },
        now,
      ),
    ).toBe('exhausted');
    expect(
      evaluateInviteStatus(
        { revokedAt: null, expiresAt: new Date('2026-12-25T12:00:00Z'), usedCount: 2, maxUses: 5 },
        now,
      ),
    ).toBe('active');
  });

  it('enforces sliding-window per-key rate limits and recovers after window elapses', () => {
    const limiter = new SlidingWindowRateLimiter(2, 10_000, true);
    expect(limiter.check('1.2.3.4', 1_000)).toEqual({ allowed: true, retryAfterSec: 0, remaining: 1 });
    expect(limiter.check('1.2.3.4', 2_000)).toEqual({ allowed: true, retryAfterSec: 0, remaining: 0 });
    const blocked = limiter.check('1.2.3.4', 3_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBe(8);

    // Other IP is unaffected
    expect(limiter.check('5.6.7.8', 3_000).allowed).toBe(true);

    // After first request expires (> 11_000), request is allowed again
    expect(limiter.check('1.2.3.4', 11_001).allowed).toBe(true);
  });

  it('computes duplicate IP and device signals across registered users', () => {
    const signals = computeDuplicateSignals([
      {
        id: 'u1',
        name: 'Alice',
        email: 'alice@example.com',
        registeredIp: '203.0.113.10',
        registeredDeviceId: 'dev-aaa',
      },
      {
        id: 'u2',
        name: 'Alice Alt',
        email: 'alice.alt@example.org',
        registeredIp: '203.0.113.10',
        registeredDeviceId: 'dev-aaa',
      },
      {
        id: 'u3',
        name: 'Bob',
        email: 'bob@example.com',
        registeredIp: '198.51.100.5',
        registeredDeviceId: 'dev-bbb',
      },
      {
        id: 'u4',
        name: 'Admin Created',
        email: 'manual@example.com',
        registeredIp: null,
        registeredDeviceId: null,
      },
    ]);

    expect(signals.get('u1')).toEqual([
      { kind: 'same_device', matchedUserId: 'u2', matchedName: 'Alice Alt', matchedEmail: 'alice.alt@example.org' },
      { kind: 'same_ip', matchedUserId: 'u2', matchedName: 'Alice Alt', matchedEmail: 'alice.alt@example.org' },
    ]);
    expect(signals.get('u3')).toEqual([]);
    expect(signals.get('u4')).toEqual([]);
  });
});

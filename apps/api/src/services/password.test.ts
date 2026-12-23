import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from './password.js';

describe('password hashing', () => {
  it('hashes with unique salt and verifies matching passwords', async () => {
    const hash1 = await hashPassword('dring-secret-pass');
    const hash2 = await hashPassword('dring-secret-pass');

    expect(hash1).not.toBe(hash2);
    expect(hash1.startsWith('scrypt:')).toBe(true);
    expect(await verifyPassword('dring-secret-pass', hash1)).toBe(true);
    expect(await verifyPassword('wrong-password', hash1)).toBe(false);
    expect(await verifyPassword('dring-secret-pass', 'invalid-format')).toBe(false);
  });
});

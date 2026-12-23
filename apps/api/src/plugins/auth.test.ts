import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { verifyAdminApiToken } from './auth.js';

describe('verifyAdminApiToken', () => {
  const expected = 'dring_test_admin_token_32_characters_minimum';

  it('accepts an exact matching token', () => {
    expect(verifyAdminApiToken(expected, expected)).toBe(true);
  });

  it('rejects wrong tokens of the same or different length', () => {
    expect(verifyAdminApiToken(`${expected.slice(0, -1)}x`, expected)).toBe(false);
    expect(verifyAdminApiToken('short', expected)).toBe(false);
    expect(verifyAdminApiToken(`${expected}-extra`, expected)).toBe(false);
  });

  it('rejects missing or empty tokens', () => {
    expect(verifyAdminApiToken(undefined, expected)).toBe(false);
    expect(verifyAdminApiToken('', expected)).toBe(false);
    expect(verifyAdminApiToken(expected, undefined)).toBe(false);
    expect(verifyAdminApiToken(expected, '')).toBe(false);
  });

  it('enforces minimum length on ADMIN_API_TOKEN when configured', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'test',
        ADMIN_API_TOKEN: 'too-short',
      }),
    ).toThrow(/at least 16 characters/);

    const cfg = loadConfig({
      NODE_ENV: 'test',
      ADMIN_API_TOKEN: expected,
    });
    expect(cfg.ADMIN_API_TOKEN).toBe(expected);

    const unsetCfg = loadConfig({
      NODE_ENV: 'test',
      ADMIN_API_TOKEN: '   ',
    });
    expect(unsetCfg.ADMIN_API_TOKEN).toBeUndefined();
  });
});

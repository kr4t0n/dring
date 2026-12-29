import { describe, expect, it } from 'vitest';
import { translate } from './i18n/helpers';
import {
  datetimeLocalToIso,
  formatDeadlineMeta,
  formatRemainingUntil,
  isoToDatetimeLocal,
} from './schedule';

describe('schedule helpers', () => {
  const t = (key: Parameters<typeof translate>[1], params?: Parameters<typeof translate>[2]) =>
    translate('en', key, params);

  it('round-trips valid ISO timestamps through datetime-local format', () => {
    const iso = '2026-12-30T15:45:00.000Z';
    const local = isoToDatetimeLocal(iso);
    expect(local).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    const back = datetimeLocalToIso(local);
    expect(back).toBe(iso);
  });

  it('returns empty string / null for null or invalid inputs', () => {
    expect(isoToDatetimeLocal(null)).toBe('');
    expect(isoToDatetimeLocal('not-a-date')).toBe('');
    expect(datetimeLocalToIso('')).toBeNull();
    expect(datetimeLocalToIso('   ')).toBeNull();
    expect(datetimeLocalToIso('invalid')).toBeNull();
  });

  it('formats remaining time across days, hours, minutes, and sub-minute windows', () => {
    const now = Date.parse('2026-12-29T12:00:00.000Z');
    expect(formatRemainingUntil('2026-12-31T15:00:00.000Z', now, t)).toBe('2d 3h left');
    expect(formatRemainingUntil('2026-12-29T14:25:00.000Z', now, t)).toBe('2h 25m left');
    expect(formatRemainingUntil('2026-12-29T12:18:00.000Z', now, t)).toBe('18m left');
    expect(formatRemainingUntil('2026-12-29T12:00:30.000Z', now, t)).toBe('<1m left');
    expect(formatRemainingUntil('2026-12-29T11:59:59.000Z', now, t)).toBeNull();
  });

  it('formats deadline metadata for active vs expired windows', () => {
    const now = Date.parse('2026-12-29T12:00:00.000Z');
    const fmt = (iso: string) => iso.slice(0, 16);
    expect(formatDeadlineMeta('2026-12-29T14:00:00.000Z', now, t, fmt)).toEqual({
      label: 'Ends 2026-12-29T14:00 (2h 0m left)',
      expired: false,
    });
    expect(formatDeadlineMeta('2026-12-29T11:00:00.000Z', now, t, fmt)).toEqual({
      label: 'Ended 2026-12-29T11:00',
      expired: true,
    });
    expect(formatDeadlineMeta(null, now, t, fmt)).toBeNull();
  });
});

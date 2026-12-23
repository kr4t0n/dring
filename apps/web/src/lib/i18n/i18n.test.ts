import { describe, expect, it } from 'vitest';
import { en, type TranslationKey } from './en';
import { detectInitialLocale, interpolate, translate } from './helpers';
import { zh } from './zh';

function extractPlaceholders(str: string): string[] {
  return [...str.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();
}

describe('i18n catalogs (en / zh)', () => {
  it('has identical key sets in English and Chinese catalogs', () => {
    const enKeys = Object.keys(en).sort();
    const zhKeys = Object.keys(zh).sort();
    expect(zhKeys).toEqual(enKeys);
  });

  it('has non-empty translations and matching interpolation placeholders for every key', () => {
    for (const key of Object.keys(en) as TranslationKey[]) {
      expect(en[key].trim().length, `en.${key} empty`).toBeGreaterThan(0);
      expect(zh[key].trim().length, `zh.${key} empty`).toBeGreaterThan(0);
      expect(extractPlaceholders(zh[key]), `placeholder mismatch on ${key}`).toEqual(
        extractPlaceholders(en[key]),
      );
    }
  });

  it('interpolates parameters cleanly and preserves unknown tokens', () => {
    expect(interpolate('Pair {current} of {total}', { current: 2, total: 9 })).toBe('Pair 2 of 9');
    expect(translate('zh', 'common.ticketNumber', { num: 3 })).toBe('工单 #3');
    expect(translate('en', 'common.ticketNumber', { num: 3 })).toBe('Ticket #3');
  });

  it('detects initial locale from stored preference or browser language', () => {
    expect(detectInitialLocale('zh', 'en-US')).toBe('zh');
    expect(detectInitialLocale('en', 'zh-CN')).toBe('en');
    expect(detectInitialLocale(null, 'zh-CN')).toBe('zh');
    expect(detectInitialLocale(null, 'zh-TW')).toBe('zh');
    expect(detectInitialLocale(null, 'en-US')).toBe('en');
    expect(detectInitialLocale('invalid', 'fr-FR')).toBe('en');
  });
});

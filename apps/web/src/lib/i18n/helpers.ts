import { en, type TranslationKey } from './en';
import { zh } from './zh';

export type Locale = 'en' | 'zh';
export type TranslationParams = Record<string, string | number>;

export const LOCALE_STORAGE_KEY = 'dring.locale';

export const CATALOGS: Record<Locale, Record<TranslationKey, string>> = {
  en,
  zh,
};

export function interpolate(template: string, params?: TranslationParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_match, key: string) => {
    const val = params[key];
    return val === undefined ? `{${key}}` : String(val);
  });
}

export function translate(
  locale: Locale,
  key: TranslationKey,
  params?: TranslationParams,
): string {
  const template = CATALOGS[locale][key] ?? en[key];
  return interpolate(template, params);
}

export function detectInitialLocale(
  stored: string | null | undefined,
  browserLanguage: string | null | undefined,
): Locale {
  if (stored === 'en' || stored === 'zh') {
    return stored;
  }
  if (browserLanguage && /^zh\b/i.test(browserLanguage.trim())) {
    return 'zh';
  }
  return 'en';
}

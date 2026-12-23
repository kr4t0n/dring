import type { UserRole } from '@dring/shared';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { en as translateKeyGuard, type TranslationKey } from './en';
import {
  detectInitialLocale,
  LOCALE_STORAGE_KEY,
  translate,
  type Locale,
  type TranslationParams,
} from './helpers';

export type { Locale, TranslationKey, TranslationParams };

const KNOWN_RUBRIC_DIM_KEYS = new Set([
  'visual_aesthetics',
  'layout_hierarchy',
  'content_fidelity',
  'coherence_flow',
]);

export interface I18nContextValue {
  locale: Locale;
  setLocale: (next: Locale) => void;
  t: (key: TranslationKey, params?: TranslationParams) => string;
  tRole: (role: UserRole) => string;
  tTicketStatus: (status: string) => string;
  tMatchStatus: (status: string) => string;
  tMatchType: (type: string, short?: boolean) => string;
  tCategory: (category: string) => string;
  tChoice: (choice: string | undefined | null) => string;
  tRelativeScore: (score: number) => { short: string; label: string };
  tRubricName: (name: string) => string;
  tRubricDimension: (
    key: string,
    fallbackLabel: string,
    fallbackDescription?: string,
  ) => { label: string; shortLabel: string; description: string };
  formatDateTime: (iso: string) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

function readInitialLocale(): Locale {
  if (typeof window === 'undefined') return 'en';
  let stored: string | null = null;
  try {
    stored = window.localStorage.getItem(LOCALE_STORAGE_KEY);
  } catch {
    stored = null;
  }
  return detectInitialLocale(stored, window.navigator?.language);
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(readInitialLocale);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, next);
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
    document.title = translate(locale, 'app.documentTitle');
  }, [locale]);

  const value = useMemo<I18nContextValue>(() => {
    const t = (key: TranslationKey, params?: TranslationParams) =>
      translate(locale, key, params);

    const tRole = (role: UserRole) => t(`role.${role}` as TranslationKey);

    const tTicketStatus = (status: string) => {
      const k = `ticketStatus.${status}` as TranslationKey;
      return k in translateKeyGuard ? t(k) : status.replaceAll('_', ' ');
    };

    const tMatchStatus = (status: string) => {
      const k = `matchStatus.${status}` as TranslationKey;
      return k in translateKeyGuard ? t(k) : status;
    };

    const tMatchType = (type: string, short = false) => {
      const prefix = short ? 'matchTypeShort' : 'matchType';
      const k = `${prefix}.${type}` as TranslationKey;
      return k in translateKeyGuard ? t(k) : type;
    };

    const tCategory = (category: string) => {
      const k = `category.${category}` as TranslationKey;
      return k in translateKeyGuard ? t(k) : category;
    };

    const tChoice = (choice: string | undefined | null) => {
      if (!choice) return t('common.unlabeled');
      const k = `choice.${choice}` as TranslationKey;
      return k in translateKeyGuard ? t(k) : t('common.unlabeled');
    };

    const tRelativeScore = (score: number) => {
      const shortKey = `score.${score}.short` as TranslationKey;
      const labelKey = `score.${score}.label` as TranslationKey;
      return {
        short: shortKey in translateKeyGuard ? t(shortKey) : String(score),
        label: labelKey in translateKeyGuard ? t(labelKey) : String(score),
      };
    };

    const tRubricName = (name: string) => {
      if (name === 'Slides Editorial Rubric') {
        return t('rubric.defaultSlidesName');
      }
      return name;
    };

    const tRubricDimension = (
      key: string,
      fallbackLabel: string,
      fallbackDescription = '',
    ) => {
      if (KNOWN_RUBRIC_DIM_KEYS.has(key)) {
        return {
          label: t(`rubric.dim.${key}.label` as TranslationKey),
          shortLabel: t(`rubric.dim.${key}.short` as TranslationKey),
          description: t(`rubric.dim.${key}.desc` as TranslationKey),
        };
      }
      return {
        label: fallbackLabel,
        shortLabel: fallbackLabel.split(' ')[0] ?? fallbackLabel,
        description: fallbackDescription,
      };
    };

    const formatDateTime = (iso: string) =>
      new Date(iso).toLocaleString(locale === 'zh' ? 'zh-CN' : 'en-US');

    return {
      locale,
      setLocale,
      t,
      tRole,
      tTicketStatus,
      tMatchStatus,
      tMatchType,
      tCategory,
      tChoice,
      tRelativeScore,
      tRubricName,
      tRubricDimension,
      formatDateTime,
    };
  }, [locale, setLocale]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useI18n must be used inside I18nProvider');
  }
  return ctx;
}

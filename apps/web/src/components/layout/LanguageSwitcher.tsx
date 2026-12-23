import { useI18n, type Locale } from '../../lib/i18n';

const OPTIONS: ReadonlyArray<{ locale: Locale; label: string }> = [
  { locale: 'en', label: 'EN' },
  { locale: 'zh', label: '中文' },
];

export function LanguageSwitcher() {
  const { locale, setLocale, t } = useI18n();

  return (
    <div
      role="group"
      aria-label={t('app.languageAria')}
      className="inline-flex items-center rounded-pill border border-grid bg-paper p-0.5"
    >
      {OPTIONS.map((opt) => {
        const active = locale === opt.locale;
        return (
          <button
            key={opt.locale}
            type="button"
            aria-pressed={active}
            onClick={() => setLocale(opt.locale)}
            className={[
              'rounded-pill px-2.5 py-0.5 text-[10.5px] font-semibold tracking-[0.02em] transition-colors duration-control',
              active ? 'bg-ink text-paper' : 'text-muted hover:text-ink',
            ].join(' ')}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

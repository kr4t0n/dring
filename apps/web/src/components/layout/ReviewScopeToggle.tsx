import { useI18n } from '../../lib/i18n';

export interface ReviewScopeToggleProps {
  includeUnapproved: boolean;
  onChange: (includeUnapproved: boolean) => void;
  label?: string;
  showLabel?: boolean;
}

export function ReviewScopeToggle({
  includeUnapproved,
  onChange,
  label,
  showLabel = true,
}: ReviewScopeToggleProps) {
  const { t } = useI18n();
  const fieldLabel = label ?? t('common.scope');

  return (
    <div className="flex flex-col gap-[6px]">
      {showLabel && (
        <span className="font-ui text-[9px] font-bold uppercase tracking-[0.08em] text-muted">
          {fieldLabel}
        </span>
      )}
      <div
        role="group"
        aria-label={fieldLabel}
        className="inline-flex h-[33px] items-center rounded-pill border border-field-border bg-field p-[3px] transition-colors duration-control hover:border-muted"
      >
        <button
          type="button"
          aria-pressed={!includeUnapproved}
          onClick={() => onChange(false)}
          className={[
            'inline-flex h-full items-center rounded-pill px-3 font-ui text-[11px] font-semibold tracking-[0.01em] transition-colors duration-control focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-ink',
            !includeUnapproved ? 'bg-ink text-paper' : 'text-muted hover:text-ink',
          ].join(' ')}
        >
          {t('common.scopeApprovedOnly')}
        </button>
        <button
          type="button"
          aria-pressed={includeUnapproved}
          onClick={() => onChange(true)}
          className={[
            'inline-flex h-full items-center rounded-pill px-3 font-ui text-[11px] font-semibold tracking-[0.01em] transition-colors duration-control focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-ink',
            includeUnapproved ? 'bg-ink text-paper' : 'text-muted hover:text-ink',
          ].join(' ')}
        >
          {t('common.scopeIncludeUnapproved')}
        </button>
      </div>
    </div>
  );
}

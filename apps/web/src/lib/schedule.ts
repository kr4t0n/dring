import type { TranslationKey, TranslationParams } from './i18n';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Converts an ISO-8601 timestamp into the browser's local `YYYY-MM-DDTHH:mm`
 * string expected by `<input type="datetime-local">`.
 */
export function isoToDatetimeLocal(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return [
    `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`,
    `${pad2(date.getHours())}:${pad2(date.getMinutes())}`,
  ].join('T');
}

/**
 * Converts a local `<input type="datetime-local">` value (`YYYY-MM-DDTHH:mm`)
 * into an ISO-8601 UTC string (with offset `Z`) accepted by the API.
 */
export function datetimeLocalToIso(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

/**
 * Formats a concise human-readable remaining duration until `endsAtIso`, or
 * `null` if the deadline has already passed (or is invalid).
 */
export function formatRemainingUntil(
  endsAtIso: string | null | undefined,
  nowMs: number,
  t: (key: TranslationKey, params?: TranslationParams) => string,
): string | null {
  if (!endsAtIso) return null;
  const endMs = Date.parse(endsAtIso);
  if (Number.isNaN(endMs) || endMs <= nowMs) return null;

  const diffMs = endMs - nowMs;
  const totalMinutes = Math.floor(diffMs / 60_000);
  if (totalMinutes < 1) {
    return t('annotate.remainingLessThanMin');
  }
  const totalHours = Math.floor(totalMinutes / 60);
  if (totalHours < 1) {
    return t('annotate.remainingMins', { mins: totalMinutes });
  }
  if (totalHours < 24) {
    return t('annotate.remainingHoursMins', {
      hours: totalHours,
      mins: totalMinutes % 60,
    });
  }
  const days = Math.floor(totalHours / 24);
  return t('annotate.remainingDaysHours', {
    days,
    hours: totalHours % 24,
  });
}

/**
 * Formats a monochrome deadline indicator for annotator queue cards and
 * workspaces (either "Ends <time> (<remaining>)" or "Ended <time>").
 */
export function formatDeadlineMeta(
  endsAtIso: string | null | undefined,
  nowMs: number,
  t: (key: TranslationKey, params?: TranslationParams) => string,
  formatDateTime: (iso: string) => string,
): { label: string; expired: boolean } | null {
  if (!endsAtIso) return null;
  const endMs = Date.parse(endsAtIso);
  if (Number.isNaN(endMs)) return null;
  const formatted = formatDateTime(endsAtIso);
  if (endMs <= nowMs) {
    return {
      label: t('annotate.endedMeta', { time: formatted }),
      expired: true,
    };
  }
  const remaining = formatRemainingUntil(endsAtIso, nowMs, t);
  return {
    label: remaining
      ? t('annotate.endsInMeta', { time: formatted, remaining })
      : t('annotate.endsAtMeta', { time: formatted }),
    expired: false,
  };
}

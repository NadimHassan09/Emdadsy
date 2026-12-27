import type { ReactElement, ReactNode } from 'react';

import { MOVEMENT_TONE_CLASSES, movementStyle } from './movement-style';

/**
 * D-145 (owner 2026-12-18): one shipment-movement card for both portals. The admin card is the source
 * of truth (date/time column, tinted card, step icon, title, location line, "Latest" badge); the client
 * portal renders the same component and simply passes no admin-only parts (source chip, "Not applied",
 * delete button, staff name).
 */

export function formatMovementDateTime(isoString: string, isArabic: boolean): { date: string; time: string } {
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return { date: '—', time: '—' };
    const date = d.toLocaleDateString(isArabic ? 'ar-SY' : 'en-GB', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const time = d.toLocaleTimeString(isArabic ? 'ar-SY' : 'en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
    return { date, time };
  } catch {
    return { date: '—', time: '—' };
  }
}

/** The card colours of an entry without a known step (old payloads), by its colour. */
export function movementColorClasses(color?: string | null): { card: string; dot: string } {
  switch (color) {
    case 'success':
      return {
        card: 'bg-emerald-50/90 border-emerald-200 text-emerald-950 dark:bg-emerald-950/30 dark:border-emerald-800 dark:text-emerald-100',
        dot: 'bg-emerald-500 ring-emerald-200 dark:ring-emerald-900',
      };
    case 'info':
      return {
        card: 'bg-blue-50/90 border-blue-200 text-blue-950 dark:bg-blue-950/30 dark:border-blue-800 dark:text-blue-100',
        dot: 'bg-blue-500 ring-blue-200 dark:ring-blue-900',
      };
    case 'error':
      return {
        card: 'bg-rose-50/90 border-rose-200 text-rose-950 dark:bg-rose-950/30 dark:border-rose-800 dark:text-rose-100',
        dot: 'bg-rose-500 ring-rose-200 dark:ring-rose-900',
      };
    case 'warning':
      return {
        card: 'bg-amber-50/90 border-amber-200 text-amber-950 dark:bg-amber-950/30 dark:border-amber-800 dark:text-amber-100',
        dot: 'bg-amber-500 ring-amber-200 dark:ring-amber-900',
      };
    default:
      return {
        card: 'bg-slate-50/90 border-slate-200 text-slate-900 dark:bg-slate-800/40 dark:border-slate-700 dark:text-slate-100',
        dot: 'bg-slate-400 ring-slate-200 dark:ring-slate-700',
      };
  }
}

/** D-145: "reached the delivery city: Aleppo" — the step title with the delivery city when it has one. */
export function movementHeadline(title: string, deliveryCity?: string | null): string {
  const city = (deliveryCity ?? '').trim();
  return city ? `${title}: ${city}` : title;
}

/**
 * D-145: the card that gets the "Latest" badge: the newest card that was applied to the order (a "not
 * applied" card is staff information, not the latest status). -1 when there is none.
 */
export function latestMovementIndex(events: ReadonlyArray<object>): number {
  if (events.length === 0) return -1;
  // The client payload has no `recordedOnly` (clients never get a not-applied card): its newest card wins.
  const i = events.findIndex((e) => !(e as { recordedOnly?: boolean | null }).recordedOnly);
  return i === -1 ? 0 : i;
}

export type MovementCardProps = {
  timestamp: string;
  isArabic: boolean;
  /** The step key without a carrier prefix (admin `movementStepKey`, client `styleKey`): its colour and icon. */
  styleKey?: string | null;
  /** Fallback colour of an entry without a known step. */
  color?: string | null;
  title: string;
  latest?: boolean;
  /** Small chips next to the title (admin only: source, "Not applied"). */
  chips?: ReactNode;
  /** Lines under the title (the carrier's own text for staff, a comment, a carrier note). */
  children?: ReactNode;
  location?: string | null;
  /** Buttons at the end of the card (admin only: delete). */
  actions?: ReactNode;
  /** `movement` (admin) or `client-movement` (client): the data-testid prefix both test suites read. */
  testIdPrefix?: string;
};

export function MovementCard({
  timestamp,
  isArabic,
  styleKey,
  color,
  title,
  latest = false,
  chips,
  children,
  location,
  actions,
  testIdPrefix = 'movement',
}: MovementCardProps): ReactElement {
  const { date, time } = formatMovementDateTime(timestamp, isArabic);
  // Owner 2026-12-12: each built-in status has its own colour and icon (by step key).
  const look = movementStyle(styleKey);
  const tone = MOVEMENT_TONE_CLASSES[look.tone];
  const styling = styleKey ? { card: tone.card, dot: tone.dot } : movementColorClasses(color);
  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-5" data-testid={`${testIdPrefix}-entry`}>
      <div
        className="flex sm:flex-col items-baseline sm:items-end justify-between sm:justify-center gap-2 sm:gap-0.5 sm:w-28 shrink-0 text-xs tabular-nums text-text-muted"
        data-testid={`${testIdPrefix}-datetime`}
      >
        <span className="font-semibold text-text-strong" data-testid={`${testIdPrefix}-date`}>
          {date}
        </span>
        <span className="text-[11px] opacity-80" data-testid={`${testIdPrefix}-time`}>
          {time}
        </span>
      </div>

      <div
        className={`flex-1 rounded-xl border p-3.5 sm:p-4 transition-all shadow-xs ${styling.card}`}
        data-testid={`${testIdPrefix}-card`}
        data-tone={styleKey ? look.tone : color ?? 'default'}
      >
        <div className="flex items-start justify-between gap-3">
          <span
            className={`mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full shadow-xs ${tone.icon}`}
            aria-hidden="true"
            data-testid={`${testIdPrefix}-icon`}
          >
            <i className={`fa-solid ${look.icon} text-[13px]`} />
          </span>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-semibold leading-snug tracking-tight" data-testid={`${testIdPrefix}-label`}>
                {title}
              </p>
              {chips}
            </div>
            {children}
            {location ? (
              <div className="flex items-center gap-1.5 pt-1 text-xs opacity-90" data-testid={`${testIdPrefix}-location`}>
                <i className="fa-solid fa-location-dot text-[11px] text-rose-500 dark:text-rose-400 shrink-0" aria-hidden="true" />
                <span className="font-medium">{location}</span>
              </div>
            ) : null}
          </div>

          {latest || actions ? (
            <div className="flex shrink-0 items-center gap-2">
              {latest ? (
                <span
                  className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/80 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-text-strong shadow-xs dark:bg-surface-panel/80"
                  data-testid={`${testIdPrefix}-latest`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${styling.dot}`} />
                  {isArabic ? 'الأحدث' : 'Latest'}
                </span>
              ) : null}
              {actions}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** The section header both portals use (route icon, title, then the action buttons). */
export function MovementSectionHeader({
  isArabic,
  meta,
  actions,
}: {
  isArabic: boolean;
  /** Admin only: carrier name and tracking number. */
  meta?: ReactNode;
  actions?: ReactNode;
}): ReactElement {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle bg-surface-card-muted px-4 py-3 sm:px-5">
      <div className="flex items-center gap-3">
        <span
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-600 ring-1 ring-brand-100 dark:bg-brand-950/50 dark:text-brand-400 dark:ring-brand-900"
          aria-hidden="true"
        >
          <i className="fa-solid fa-route text-sm" />
        </span>
        <div>
          <h2 className="text-sm font-semibold text-text-strong">{isArabic ? 'حركة الشحنة' : 'Shipment Movement'}</h2>
          {meta}
        </div>
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/** The refresh button of the section header (same in both portals). */
export function MovementRefreshButton({
  isArabic,
  busy,
  onClick,
}: {
  isArabic: boolean;
  busy?: boolean;
  onClick: () => void;
}): ReactElement {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className="inline-flex items-center gap-1.5 rounded-lg border border-border-default bg-surface-card px-3 py-1.5 text-xs font-medium text-text-subtle transition-all hover:bg-surface-hover hover:text-text-strong disabled:opacity-50"
      title={isArabic ? 'تحديث حركة الشحنة' : 'Refresh shipment movement'}
    >
      <i className={`fa-solid fa-arrows-rotate text-[11px] ${busy ? 'fa-spin' : ''}`} aria-hidden="true" />
      <span>{isArabic ? 'تحديث' : 'Refresh'}</span>
    </button>
  );
}

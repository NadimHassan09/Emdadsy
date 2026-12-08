import type { ReactNode } from 'react';
import { isArabicUi } from '../../lib/ui-text';

/** One line of a scan session: green when recorded, amber for a warning, red when it failed. */
export type ScanResultItem = {
  key: string;
  status: 'ok' | 'warning' | 'error';
  text: ReactNode;
  /** Extra line under the text (time, return number…). */
  detail?: ReactNode;
  duplicate?: boolean;
};

const TONE: Record<ScanResultItem['status'], { row: string; icon: string }> = {
  ok: {
    row: 'border-emerald-200 bg-emerald-50/60 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-100',
    icon: 'fa-circle-check text-emerald-500',
  },
  warning: {
    row: 'border-amber-200 bg-amber-50/70 text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100',
    icon: 'fa-triangle-exclamation text-amber-500',
  },
  error: {
    row: 'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-100',
    icon: 'fa-circle-exclamation text-rose-500',
  },
};

/** M2-06: every code scanned in this window, newest first, instead of only the last one. */
export function ScanResultList({
  items,
  isArabic = isArabicUi(),
  emptyText,
}: {
  items: ScanResultItem[];
  isArabic?: boolean;
  emptyText?: string;
}) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const label = t('Scanned codes', 'الرموز الممسوحة');
  return (
    <section className="space-y-1.5">
      <div className="flex items-baseline justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-text-muted">{label}</h3>
        <span className="text-xs tabular-nums text-text-faint">{items.length}</span>
      </div>
      <ol aria-label={label} className="max-h-64 space-y-1 overflow-y-auto pe-1">
        {items.map((it) => (
          <li
            key={it.key}
            data-status={it.status}
            className={`flex items-start gap-2 rounded-lg border px-3 py-1.5 text-sm ${TONE[it.status].row}`}
          >
            <i className={`fa-solid mt-0.5 text-xs ${TONE[it.status].icon}`} aria-hidden />
            <div className="min-w-0 flex-1">
              <div className="break-words">{it.text}</div>
              {it.detail ? <div className="mt-0.5 text-xs opacity-75">{it.detail}</div> : null}
            </div>
            {it.duplicate ? (
              <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
                {t('Already scanned', 'تم مسحه مسبقاً')}
              </span>
            ) : null}
          </li>
        ))}
      </ol>
      {items.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-3 py-2 text-center text-xs text-text-faint">
          {emptyText ?? t('Scanned waybills appear here, newest first.', 'تظهر البوالص الممسوحة هنا، الأحدث أولاً.')}
        </p>
      ) : null}
    </section>
  );
}

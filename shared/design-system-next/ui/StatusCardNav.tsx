import type { ReactElement } from 'react';

export type StatusCardItem = {
  value: string;
  label?: string;
  labelEn?: string;
  labelAr?: string;
  count?: number;
  tone?: string;
  ring?: string;
  description?: string;
};

export type StatusCardNavProps = {
  items: StatusCardItem[];
  value: string;
  onChange: (value: string) => void;
  isArabic?: boolean;
  title?: string;
  ariaLabel?: string;
  className?: string;
  gridClassName?: string;
};

export const STATUS_CARD_TONES = {
  slate: {
    tone: 'border-slate-200 bg-slate-50 text-slate-800 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100',
    ring: 'ring-slate-400',
  },
  emerald: {
    tone: 'border-emerald-200 bg-emerald-50 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-100',
    ring: 'ring-emerald-500',
  },
  rose: {
    tone: 'border-rose-200 bg-rose-50 text-rose-950 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-100',
    ring: 'ring-rose-500',
  },
  amber: {
    tone: 'border-amber-200 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100',
    ring: 'ring-amber-500',
  },
  blue: {
    tone: 'border-blue-200 bg-blue-50 text-blue-950 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-100',
    ring: 'ring-blue-500',
  },
  purple: {
    tone: 'border-purple-200 bg-purple-50 text-purple-950 dark:border-purple-800 dark:bg-purple-950/40 dark:text-purple-100',
    ring: 'ring-purple-500',
  },
  cyan: {
    tone: 'border-cyan-200 bg-cyan-50 text-cyan-950 dark:border-cyan-800 dark:bg-cyan-950/40 dark:text-cyan-100',
    ring: 'ring-cyan-500',
  },
} as const;

/** Old tone strings → v5 status-card tones (the colours live in shared/ds5/ds5.css). */
const V5_TONE: Record<string, string> = {
  slate: 'neutral',
  emerald: 'success',
  rose: 'danger',
  amber: 'warning',
  blue: 'blue',
  purple: 'violet',
  cyan: 'teal',
};

function v5Tone(tone: string | undefined): string {
  if (!tone) return 'neutral';
  for (const [key, def] of Object.entries(STATUS_CARD_TONES)) {
    if (def.tone === tone) return V5_TONE[key] ?? 'neutral';
  }
  for (const key of Object.keys(V5_TONE)) {
    if (tone.includes(`${key}-`)) return V5_TONE[key];
  }
  return 'neutral';
}

function formatCount(value: number | undefined): string {
  if (value == null || Number.isNaN(value)) return '—';
  return value.toLocaleString('en-US');
}

/**
 * Status cards (Emdad v5): one tinted card per status with the count on top; the selected card is
 * outlined. Same props as before, so every list page picks up the v5 look.
 */
export function StatusCardNav({
  items,
  value,
  onChange,
  isArabic = typeof document !== 'undefined' && document.documentElement.dir === 'rtl',
  title,
  ariaLabel,
  className = '',
}: StatusCardNavProps): ReactElement {
  const selectedValue = value || '';
  const labelText = title || (isArabic ? 'الحالات العامة' : 'General statuses');
  const navAria = ariaLabel || labelText;

  return (
    <section aria-label={navAria} className={`my-3 ${className}`}>
      {title ? <h2 className="mb-2 text-sm font-medium text-text-muted">{title}</h2> : null}
      <div role="group" aria-label={navAria} className="ed-statcards">
        {items.map((item) => {
          const active = selectedValue === item.value;
          const displayLabel = isArabic
            ? item.labelAr ?? item.label ?? item.labelEn ?? item.value
            : item.labelEn ?? item.label ?? item.labelAr ?? item.value;
          return (
            <button
              key={item.value || 'all'}
              type="button"
              aria-pressed={active}
              title={item.description || displayLabel}
              onClick={() => onChange(item.value)}
              className="ed-statcard"
              data-tone={v5Tone(item.tone)}
            >
              <span className="ed-statcard-top">
                <span className="ed-statcard-count">{formatCount(item.count)}</span>
                <span className="ed-statcard-icon ed-statcard-dot" aria-hidden="true" />
              </span>
              <span className="ed-statcard-label">{displayLabel}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

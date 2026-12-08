/**
 * Shared filter action button styles (list pages, report filters, FilterBar). Emdad v5: pill buttons;
 * Apply is the emerald primary, Reset is a quiet outline (filters apply on change, Reset only clears).
 */

/** Apply filters — emerald primary pill. */
export const FILTER_APPLY_BUTTON_CLASS =
  '!rounded-full border border-cta bg-cta px-4 py-2 text-sm font-medium text-white ' +
  'hover:border-cta-hover hover:bg-cta-hover hover:text-white ' +
  'disabled:opacity-40 disabled:text-white';

/** Reset / clear / cancel — outline pill. */
export const FILTER_RESET_BUTTON_CLASS =
  '!rounded-full border border-border bg-surface-panel px-4 py-2 text-sm font-medium text-text-strong ' +
  'hover:border-border-strong hover:bg-surface-hover ' +
  'disabled:opacity-40';

import type { ReactElement } from 'react';

/**
 * Owner 2026-12-12: a Show / Hide button for a long order-page section (the timeline, the carrier
 * events). The section starts collapsed; the count tells staff how much is inside.
 */
export function SectionCollapseToggle({
  open,
  onToggle,
  count,
  isArabic,
  controls,
  testId,
}: {
  open: boolean;
  onToggle: () => void;
  count?: number;
  isArabic: boolean;
  /** id of the element the button shows or hides. */
  controls: string;
  testId: string;
}): ReactElement {
  const countText = typeof count === 'number' ? ` (${count})` : '';
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-controls={controls}
      data-testid={testId}
      className="inline-flex items-center gap-1.5 rounded-lg border border-border-default bg-surface-card px-2.5 py-1 text-xs font-medium text-text-subtle transition-colors hover:bg-surface-hover hover:text-text-strong"
    >
      <i className={`fa-solid ${open ? 'fa-chevron-up' : 'fa-chevron-down'} text-[10px]`} aria-hidden="true" />
      <span>
        {open ? (isArabic ? 'إخفاء' : 'Hide') : isArabic ? `عرض${countText}` : `Show${countText}`}
      </span>
    </button>
  );
}

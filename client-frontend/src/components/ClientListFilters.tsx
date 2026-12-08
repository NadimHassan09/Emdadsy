import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import { Button, FilterBar, Sheet, type FilterChip } from '@ds5';

/** Filters apply on change (typed text debounced 350ms); nothing happens while `blocked`. */
export function useApplyOnChange(draft: object, applied: object, apply: () => void, blocked = false): void {
  const applyRef = useRef(apply);
  applyRef.current = apply;
  const pending = JSON.stringify(draft) !== JSON.stringify(applied);
  const key = JSON.stringify(draft);

  useEffect(() => {
    if (!pending || blocked) return;
    const timer = setTimeout(() => applyRef.current(), 350);
    return () => clearTimeout(timer);
  }, [key, pending, blocked]);
}

/** v5 list filter row: search, rare filters in a side sheet, active filters as removable chips. */
export function ClientListFilters({
  isArabic,
  search,
  chips = [],
  moreCount,
  onReset,
  quick,
  children,
}: {
  isArabic: boolean;
  search?: { value: string; onChange: (v: string) => void; placeholder: string; label: string };
  chips?: FilterChip[];
  moreCount?: number;
  onReset: () => void;
  quick?: ReactNode;
  /** Fields of the "More filters" sheet. */
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const moreLabel = isArabic ? 'فلاتر أخرى' : 'More filters';
  const resetLabel = isArabic ? 'إعادة تعيين الكل' : 'Reset all';

  return (
    <div className="ed-scope">
      <FilterBar
        search={search}
        quick={quick}
        moreLabel={moreLabel}
        moreCount={moreCount}
        onMore={children ? () => setOpen(true) : undefined}
        chips={chips}
        resetLabel={resetLabel}
        onResetAll={onReset}
        removeLabel={(label) => (isArabic ? `إزالة فلتر ${label}` : `Remove ${label} filter`)}
      />
      {children ? (
        <Sheet
          open={open}
          title={moreLabel}
          onClose={close}
          closeLabel={isArabic ? 'إغلاق' : 'Close'}
          footer={
            <>
              <Button variant="ghost" onClick={onReset}>
                {resetLabel}
              </Button>
              <Button onClick={close}>{isArabic ? 'تم' : 'Done'}</Button>
            </>
          }
        >
          {children}
        </Sheet>
      ) : null}
    </div>
  );
}

import { useState } from 'react';

import { BarcodeScanModal } from '../BarcodeScanModal';
import { FilterPanel } from '../FilterPanel';
import { FilterScanField } from '../FilterScanField';
import { SelectField } from '../SelectField';
import type { TaskLineFilters } from '../../lib/task-line-filters';
import { tr } from '../../lib/ui-text';

export type TaskLineStatusOption = { value: string; label: string };

export function TaskLinesFilterCard({
  draft,
  onDraftChange,
  onApply,
  onReset,
  onBarcodeScan,
  resultCount,
  totalCount,
  statusOptions,
  searchPlaceholder = tr('SKU, product name, barcode, or lot', 'SKU أو اسم المنتج أو الباركود أو الدفعة'),
}: {
  draft: TaskLineFilters;
  onDraftChange: (next: TaskLineFilters) => void;
  onApply: () => void;
  onReset: () => void;
  /** Called with scanned code; parent should update draft/applied filters. */
  onBarcodeScan?: (code: string) => void;
  resultCount: number;
  totalCount: number;
  statusOptions: TaskLineStatusOption[];
  searchPlaceholder?: string;
}) {
  const [scanOpen, setScanOpen] = useState(false);
  const showingFiltered = resultCount !== totalCount;

  function handleScan(code: string) {
    const trimmed = code.trim();
    if (!trimmed) return;
    if (onBarcodeScan) {
      onBarcodeScan(trimmed);
    } else {
      onDraftChange({ ...draft, search: trimmed });
      onApply();
    }
    setScanOpen(false);
  }

  return (
    <>
      <FilterPanel
        title={tr('Filters', 'المرشحات')}
        onApply={onApply}
        onReset={onReset}
        applyLabel={tr('Apply filters', 'تطبيق المرشحات')}
        resetLabel={tr('Reset filters', 'إعادة ضبط المرشحات')}
        className="!mb-0"
      >
        <FilterScanField
          label={tr('Search', 'بحث')}
          value={draft.search}
          onChange={(search) => onDraftChange({ ...draft, search })}
          placeholder={searchPlaceholder}
          scanTitle={tr('Scan barcode to search', 'امسح الباركود للبحث')}
          scanAriaLabel={tr('Scan barcode', 'مسح الباركود')}
          onScanClick={() => setScanOpen(true)}
        />
        <SelectField
          label={tr('Line status', 'حالة السطر')}
          name="taskLineStatus"
          value={draft.status}
          onChange={(e) => onDraftChange({ ...draft, status: e.target.value })}
          options={statusOptions}
        />
      </FilterPanel>
      {showingFiltered ? (
        <p className="mb-4 text-xs text-text-muted">
          {tr('Showing', 'عرض')} {resultCount} {tr('of', 'من')} {totalCount} {tr('lines', 'سطر')}
        </p>
      ) : null}

      <BarcodeScanModal
        open={scanOpen}
        onClose={() => setScanOpen(false)}
        onScan={handleScan}
      />
    </>
  );
}

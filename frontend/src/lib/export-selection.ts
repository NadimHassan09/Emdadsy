/**
 * Owner 2026-12-07: an export follows the page. Ticked rows → only those rows (still inside the
 * filters); nothing ticked → the whole filtered list. The server takes at most 500 ids per export.
 */
export const EXPORT_MAX_SELECTED = 500;

export function withExportSelection<T extends object>(
  params: T,
  selected: ReadonlySet<string>,
  isArabic = false,
): T & { ids?: string[] } {
  if (selected.size === 0) return { ...params };
  if (selected.size > EXPORT_MAX_SELECTED) {
    throw new Error(
      isArabic
        ? `يمكن تصدير ${EXPORT_MAX_SELECTED} سطر محدد كحد أقصى. ألغِ تحديد بعضها أو صدّر بدون تحديد.`
        : `You can export at most ${EXPORT_MAX_SELECTED} selected rows. Untick some, or export with nothing ticked.`,
    );
  }
  return { ...params, ids: [...selected] };
}

/** The export button caption: "Export Excel (10 selected)" when rows are ticked. */
export function exportCaption(base: string, selectedCount: number, isArabic: boolean): string {
  if (selectedCount === 0) return base;
  return isArabic ? `${base} (${selectedCount} محدد)` : `${base} (${selectedCount} selected)`;
}

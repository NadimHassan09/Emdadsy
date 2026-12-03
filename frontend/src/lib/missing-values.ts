import type { MissingValueRow } from '../api/finance';

/** FIN-0009: rows the admin may tick for a bulk correction (open and correctable). */
export function isSelectableMissingValue(row: Pick<MissingValueRow, 'status' | 'correctable'>): boolean {
  return row.status === 'open' && row.correctable;
}

/** A bulk correction needs at least one row, a value and a reason of 3+ characters. */
export function bulkCorrectionProblem(
  selected: number,
  value: string,
  reason: string,
  isArabic: boolean,
): string | null {
  if (selected === 0) return isArabic ? 'اختر قيمة واحدة على الأقل.' : 'Select at least one value.';
  if (!value.trim()) return isArabic ? 'أدخل القيمة الصحيحة.' : 'Enter the correct value.';
  if (reason.trim().length < 3) return isArabic ? 'اذكر سبب التصحيح.' : 'Give a reason for the correction.';
  return null;
}

/**
 * FIN-0011: a received product without weight and dimensions is not corrected here: staff measure it
 * and enter the values on the product's edit form, which closes the row.
 */
export function editLinkForMissingValue(
  row: Pick<MissingValueRow, 'status' | 'entityType' | 'entityId' | 'field'>,
): string | null {
  if (row.status !== 'open') return null;
  if (row.entityType === 'product' && row.field === 'measurements') {
    return `/products?edit=${encodeURIComponent(row.entityId)}`;
  }
  return null;
}

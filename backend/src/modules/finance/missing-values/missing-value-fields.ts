import { Prisma } from '@prisma/client';

import { AuthPrincipal } from '../../../common/auth/current-user.types';

/**
 * FIN-0009 (D-009): the registry of financial fields that can be missing.
 * Each field says how a correction is checked and how it is written back to its record.
 * Later milestones register their fields here (for example an order's shipping fee); a marker for
 * a field that is not registered cannot be corrected, so no value is ever written blindly.
 */
export type MissingValueMarker = {
  id: string;
  companyId: string;
  entityType: string;
  entityId: string;
  field: string;
};

export type MissingValueField = {
  /** `entityType.field`, the key of the registry. */
  key: string;
  label: { en: string; ar: string };
  /**
   * Returns an error message, or null when the value is acceptable. Leave out (with `apply`) for a
   * field that is listed but corrected on its own form, not from Needs attention.
   */
  validate?: (value: string) => string | null;
  /** Writes the corrected value to the record, inside the correction's transaction. */
  apply?: (
    tx: Prisma.TransactionClient,
    marker: MissingValueMarker,
    value: string,
    by: { user: AuthPrincipal; reason: string },
  ) => Promise<void>;
};

const FIELDS = new Map<string, MissingValueField>();

export function missingValueKey(entityType: string, field: string): string {
  return `${entityType}.${field}`;
}

export function registerMissingValueField(def: MissingValueField): void {
  FIELDS.set(def.key, def);
}

export function unregisterMissingValueField(key: string): void {
  FIELDS.delete(key);
}

export function getMissingValueField(entityType: string, field: string): MissingValueField | undefined {
  return FIELDS.get(missingValueKey(entityType, field));
}

export function listMissingValueFields(): { key: string; label: { en: string; ar: string } }[] {
  return [...FIELDS.values()].map((f) => ({ key: f.key, label: f.label }));
}

/** Shared check for money corrections: a non-negative amount with at most 2 decimals. */
export function validateMoneyValue(value: string): string | null {
  return /^\d+(\.\d{1,2})?$/.test(value.trim())
    ? null
    : 'Enter an amount like 12.50 (no more than 2 decimals). / أدخل مبلغاً مثل 12.50.';
}

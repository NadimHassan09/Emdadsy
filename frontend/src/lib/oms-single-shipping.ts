/**
 * When the single-order shipping window may save.
 * M2-08: the street is optional, so it no longer decides this.
 */
export type SingleShippingSaveState = {
  hasForm: boolean;
  quotesRefreshing: boolean;
  packingInvalid: boolean;
  isBabel: boolean;
  babelValidationError: string | null | undefined;
  providerCode: string | null | undefined;
  selectedCarrierAvailable: boolean;
  /** Kept for callers; the street does not block saving. */
  addressLine2?: string | null;
};

export function singleShippingCanSave(s: SingleShippingSaveState): boolean {
  return (
    s.hasForm &&
    !s.quotesRefreshing &&
    !s.packingInvalid &&
    (!s.isBabel || !s.babelValidationError) &&
    Boolean(s.providerCode?.trim()) &&
    s.selectedCarrierAvailable
  );
}

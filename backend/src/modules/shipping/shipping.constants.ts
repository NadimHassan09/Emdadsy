/** Canonical Babel Express provider code (no Nest DI — safe for circular-free imports). */
export const BABEL_EXPRESS_CODE = 'BABEL_EXPRESS';

/** Canonical Sila-SY provider code. */
export const SILA_SY_CODE = 'SILA_SY';

/** SENA Express: retired (D-169). The code stays, for the label and the history of its old shipments. */
export const SENA_EXPRESS_CODE = 'SENA_EXPRESS';

/** D-169: carriers that are offered nowhere and get no request; their webhook address answers 410. */
export function isRetiredCarrier(code: string | null | undefined): boolean {
  return code?.trim().toUpperCase() === SENA_EXPRESS_CODE;
}
export const RETIRED_CARRIER_MESSAGE =
  'This carrier is not offered any more. Choose another one. / هذا الناقل لم يعد متاحاً. اختر ناقلاً آخر.';

/** Canonical Delivery Joud (Deliveroo Joud / Olivery) provider code. */
export const DELIVERY_JOUD_CODE = 'DELIVERY_JOUD';

/** Canonical Fatih Cargo (الفاتح) store API v2 provider code. */
export const FATIH_CARGO_CODE = 'FATIH_CARGO';

/** In-process carrier. Registered only when SHIPPING_MOCK_ENABLED=true. */
export const MOCK_CARRIER_CODE = 'MOCK_CARRIER';


/** Pseudo-provider for Manual shipping in bulk selection (not a registry adapter). */
export const MANUAL_SHIPPING_CODE = 'MANUAL';

/** Controlled concurrency for bulk carrier API calls (legacy global pool). */
export const BULK_SHIPPING_CONCURRENCY = 2;

/** Per-platform concurrency for OMS Send Shipment (provider-aware). */
export const SEND_CONCURRENCY_BY_PROVIDER: Record<string, number> = {
  BABEL_EXPRESS: 2,
  SILA_SY: 3,
  DELIVERY_JOUD: 2,
  FATIH_CARGO: 2,
};

export const SEND_CONCURRENCY_DEFAULT = 2;

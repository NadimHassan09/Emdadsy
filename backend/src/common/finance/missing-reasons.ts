/**
 * FIN-0031: why a financial value is missing, in plain words for notifications.
 * The same code can mean different things per field (for example `no_rate`).
 */
const TEXT: Record<string, Record<string, string>> = {
  shipping_fee: {
    no_configuration: 'no shipping fee rates are set up',
    weight_settings_incomplete: 'the global weight policy is not configured',
    no_rate: 'no rate group covers the destination',
    missing_weight: 'a product on the order has no weight',
    currency_mismatch: 'the order currency is not USD',
  },
  fee_rules: {
    no_m8_rates: 'the plan needs its Milestone 8 order fee rates',
  },
  carrier_cost: {
    no_cost: 'the carrier has not sent a cost',
    no_rate: 'the SYP cost has no exchange rate yet',
    no_shipment: 'the order has no carrier shipment',
  },
};

export function missingReasonText(field: string, reason: string | null | undefined): string | null {
  if (!reason) return null;
  return TEXT[field]?.[reason] ?? null;
}

/**
 * Finance → Carrier Internal Costs (owner 2026-12-16: the filters "did not work", only 25 of 2,678
 * shipments could be seen, and the screen was unreadable on a phone).
 */

export const CARRIER_COST_PAGE_SIZES = [25, 50, 100] as const;

export type CarrierCostFilters = {
  search: string;
  providerCode: string;
  paidStatus: 'all' | 'paid' | 'unpaid';
  page: number;
  limit: number;
};

export const CARRIER_COST_FILTERS: CarrierCostFilters = {
  search: '',
  providerCode: '',
  paidStatus: 'all',
  page: 1,
  limit: 25,
};

/**
 * Where the cost came from. Production on 2026-12-16: quote 836, poll 374, booking 12, none 1,456. The
 * screen used to print the raw key ("quote") or call an empty source "automatic estimate".
 */
export function costSourceLabel(source: string | null | undefined, ar: boolean): string {
  switch (source) {
    case 'quote':
      return ar ? 'عرض سعر الناقل' : 'Carrier quote';
    case 'booking':
      return ar ? 'سعر الحجز' : 'Booking price';
    case 'poll':
      return ar ? 'تحديث من الناقل' : 'Carrier update';
    case 'manual':
      return ar ? 'إدخال يدوي' : 'Entered by staff';
    case 'invoice':
    case 'carrier_invoice':
      return ar ? 'فاتورة الناقل' : 'Carrier invoice';
    case 'api_estimate':
      return ar ? 'تقدير آلي' : 'Automatic estimate';
    case null:
    case undefined:
    case '':
      return ar ? 'غير محدد' : 'Not recorded';
    default:
      return source;
  }
}

/** The provider filter's options: the carriers that really have shipments, never a hard-coded list. */
export function providerOptions(
  providers: Array<{ code: string; name: string; count: number }> | undefined,
  selected: string,
): Array<{ value: string; label: string }> {
  const list = (providers ?? []).map((p) => ({ value: p.code, label: `${p.name} (${p.count.toLocaleString('en-US')})` }));
  // A provider chosen earlier (URL, saved filters) stays selectable even before the list arrives.
  if (selected && !list.some((o) => o.value.toUpperCase() === selected.toUpperCase())) {
    list.unshift({ value: selected, label: selected });
  }
  return list;
}

export function paidStatusLabel(status: 'all' | 'paid' | 'unpaid', ar: boolean, counts?: { paid: number; unpaid: number }): string {
  const n = (v: number | undefined) => (v == null ? '' : ` (${v.toLocaleString('en-US')})`);
  if (status === 'paid') return (ar ? 'مدفوع' : 'Paid') + n(counts?.paid);
  if (status === 'unpaid') return (ar ? 'غير مدفوع' : 'Unpaid') + n(counts?.unpaid);
  return (ar ? 'الكل' : 'All') + n(counts ? counts.paid + counts.unpaid : undefined);
}

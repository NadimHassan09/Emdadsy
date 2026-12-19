/**
 * Client 2026-12-19: the admin OMS orders list shows the governorate (order.city) and the
 * city / area inside it (order.district) as two columns, so the list item must carry both.
 */
import { serializeOmsOrderListItem } from './oms-order.mapper';

const order = (over: Record<string, unknown> = {}) =>
  ({
    id: 'o1',
    orderNumber: 'OMS-1',
    companyId: 'c1',
    status: 'confirmed',
    currency: 'USD',
    city: 'دمشق',
    district: 'المزة',
    lines: [],
    ...over,
  }) as unknown as Parameters<typeof serializeOmsOrderListItem>[0];

describe('OMS list item: governorate and city / area', () => {
  it('sends the governorate (city) and the city / area (district)', () => {
    const out = serializeOmsOrderListItem(order());
    expect(out.city).toBe('دمشق');
    expect(out.district).toBe('المزة');
  });

  it('an order without an area sends null, not undefined', () => {
    const out = serializeOmsOrderListItem(order({ district: null }));
    expect(out.district).toBeNull();
    expect(serializeOmsOrderListItem(order({ district: undefined })).district).toBeNull();
  });
});

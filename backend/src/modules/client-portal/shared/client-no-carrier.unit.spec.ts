import { clientSafeText, clientTimelineEvents, scrubInternalKeys } from './client-payload-scrub';
import { clientReturnView } from './client-return-view';
import { publicOmsOrder, publicOutboundOrder } from '../external-api/public-order.serialize';
import {
  CLIENT_OMS_EXPORT_COLUMNS,
  CLIENT_OUTBOUND_EXPORT_COLUMNS,
  orderedColumnIds,
} from '../order-export/client-order-export.columns';

/** Owner rule: for a client, EMDAD is the carrier. The database suite is client-no-carrier.integration.ts. */
describe('client never learns of the carrier: fields', () => {
  it('drops every carrier field at any depth, keeps the tracking number key as null', () => {
    const shippedAt = new Date();
    const out = scrubInternalKeys({
      orderNumber: 'OUT-1', carrier: 'Babel Express', trackingNumber: '123', shippingMethod: 'carrier', shippedAt,
      babelNeighbourhoodId: 5, awbPending: true, carrierUpdatesDisabledReason: 'x',
      omsOrder: { id: 'o', shippingProviderCode: 'BABEL_EXPRESS', shippingServiceId: 's', shippingHubId: 'h', city: 'دمشق' },
      lines: [{ sku: 'A', trackingType: 'none' }],
    });
    expect(out).toEqual({
      orderNumber: 'OUT-1', trackingNumber: null, shippedAt, omsOrder: { id: 'o', city: 'دمشق' }, lines: [{ sku: 'A', trackingType: 'none' }],
    });
  });
});

describe('client never learns of the carrier: the names of events', () => {
  const events = [
    { id: 'e1', eventType: 'carrier.updates_disabled', payload: { reason: 'x' } },
    { id: 'e2', eventType: 'carrier.tracking.in_transit', payload: { providerCode: 'BABEL_EXPRESS', awb: '9' } },
    { id: 'e3', eventType: 'order.carrier_changed', payload: { from: 'A', to: 'B' } },
    { id: 'e4', eventType: 'oms.delivered', payload: null },
  ];
  const shown = [
    { id: 'e1', eventType: 'shipment.update', payload: null },
    { id: 'e2', eventType: 'shipment.update', payload: null },
    { id: 'e4', eventType: 'oms.delivered', payload: null },
  ];

  it('one neutral name for all of them, in whatever order the two filters run', () => {
    expect(clientTimelineEvents(events)).toEqual(shown);
    expect(clientTimelineEvents(scrubInternalKeys(events))).toEqual(shown);
    expect(scrubInternalKeys(clientTimelineEvents(events))).toEqual(shown);
  });

  it('also in an answer that only passes the last filter, such as the one after a cancel or an edit', () => {
    expect(scrubInternalKeys({ id: 'o', timeline: events })).toEqual({ id: 'o', timeline: shown });
    expect(scrubInternalKeys({ event_type: 'carrier.order_delivered', metadata: { awb: '9' } })).toEqual({ event_type: 'shipment.update', metadata: null });
  });

  it('the list staff read is not changed', () => expect(events[0].eventType).toBe('carrier.updates_disabled'));
});

describe('client never learns of the carrier: text', () => {
  it.each([
    ['Automated return stage (return_created) for AWB 123. Awaiting physical warehouse receipt.', null],
    ['Auto-cancelled: carrier confirmed delivery for AWB 123. اتصلت بالزبون\nوافق', null],
    ['Carrier Return (123)', null],
    ['بوليصة 123 لدى شركة الشحن', null],
    ['Customer changed their mind (carrier Babel Express said: already collected (hub 4))', 'Customer changed their mind'],
    ['The size is wrong', 'The size is wrong'],
    ['سلّم الطلب للجار', 'سلّم الطلب للجار'],
    // Words that only contain a carrier's name, or a courier's word used by the client, are not touched.
    ['المنتج موجود عند المندوب', 'المنتج موجود عند المندوب'],
    ['', null],
    [null, null],
  ])('%s -> %s', (text, shown) => expect(clientSafeText(text)).toBe(shown));

  it('a staff line stays when a system line about the carrier is next to it', () => {
    expect(clientSafeText('Automated return stage (returned_to_sender) for AWB 123.\nReceived with a broken box')).toBe('Received with a broken box');
  });
});

describe('client never learns of the carrier: returns', () => {
  const base = { id: 'r', lines: [{ id: 'l', damagedDisposition: 'scrap' }] };

  it("a return the carrier opened shows no reason: it is the courier's own text", () => {
    const out = clientReturnView({
      ...base, reason: 'سكر الخط', notes: 'Automated return stage (return_created) for AWB 9.', carrierAwb: '9', carrierReturnCreatedAt: new Date(),
    });
    expect(out).toEqual({ id: 'r', reason: null, notes: null, lines: [{ id: 'l' }] });
  });

  it("the client's own words stay after the carrier reports the same return", () => {
    const out = clientReturnView({ ...base, reason: 'Wrong size', notes: 'Wrong size', carrierAwb: '9', carrierReturnCreatedAt: new Date() });
    expect(out).toMatchObject({ notes: 'Wrong size' });
  });

  it('the number of the carrier is removed from a note staff typed, even without the word AWB', () => {
    const out = clientReturnView({ ...base, reason: null, notes: 'Box 260303380991 came back wet', carrierAwb: '260303380991', carrierReturnCreatedAt: null });
    expect(out.notes).toBe('Box came back wet');
  });

  it('does not change the object staff read, and handles a page and an empty value', () => {
    const row = { ...base, reason: 'x', notes: null, carrierAwb: '9' };
    expect(clientReturnView({ items: [row], total: 1 })).toEqual({ items: [{ id: 'r', reason: 'x', notes: null, lines: [{ id: 'l' }] }], total: 1 });
    expect(row.carrierAwb).toBe('9');
    expect(clientReturnView(null)).toBeNull();
  });
});

describe('client never learns of the carrier: API and exports', () => {
  it('the API has no carrier field; trackingNumber stays, always null', () => {
    const order = { id: 'x', orderNumber: 'N', carrier: 'Babel', trackingNumber: '123' } as never;
    for (const view of [publicOmsOrder(order), publicOutboundOrder(order)]) {
      expect(view).toHaveProperty('trackingNumber', null);
      expect(JSON.stringify(view)).not.toMatch(/carrier/i);
    }
  });

  it('no tracking column is offered, and an old saved choice of it is ignored', () => {
    for (const columns of [CLIENT_OMS_EXPORT_COLUMNS, CLIENT_OUTBOUND_EXPORT_COLUMNS]) {
      expect(columns.map((c) => c.id)).not.toContain('tracking_number');
      expect(orderedColumnIds(columns, ['order_number', 'tracking_number', 'status'])).toEqual(['order_number', 'status']);
    }
  });
});

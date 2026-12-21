/**
 * M2-02a part 1 — client Orders table: contents + latest movement, never a carrier name.
 * Client: "إظهار تفاصيل محتوى الشحنة وآخر حالة حركة للشحنة بشكل واضح في جدول الطلبات".
 * Owner: carrier names and operational integration details must not reach the client.
 */
import { readFileSync } from 'node:fs';
import { Prisma } from '@prisma/client';
import { join } from 'node:path';

import * as ShippingConstants from '../../shipping/shipping.constants';
import { serializeOmsOrderListItem } from '../../oms/oms-order.mapper';
import { ClientOmsOrdersService } from './client-oms-orders.service';
import { scrubCarrierNames } from './client-carrier-scrub';
import { mergeStoredRows } from '../../shipping/movement-events';
import { clientLatestMovement } from './client-latest-movement';

const CO_A = '00000000-0000-4000-8000-0000000000aa';
const CO_B = '00000000-0000-4000-8000-0000000000bb';
const client = { id: 'cu-1', companyId: CO_A, role: 'client_admin', email: 'c@a.test' } as never;

/** Carrier names that must never reach a client (codes, seeded names, names typed by admins). */
const SEEDED_NAMES = [
  ...readFileSync(join(__dirname, '../../shipping/shipping.service.ts'), 'utf8').matchAll(
    /\{\s*code:\s*\w+,\s*name:\s*'([^']+)'\s*\}/g,
  ),
].map((m) => m[1]);
const CARRIER_CODES = Object.entries(ShippingConstants)
  .filter(([k, v]) => k.endsWith('_CODE') && typeof v === 'string' && v !== ShippingConstants.MANUAL_SHIPPING_CODE)
  .map(([, v]) => v as string);
const TYPED_NAMES = ['Babel Express', 'Babel', 'ترابط', 'ديليفرو جود', 'الفاتح (Fatih Cargo)'];
const FORBIDDEN = /babel|بابل|sila|صلة|sena|سينا|joud|جود|deliveroo|ديليفرو|fatih|الفاتح|ترابط|tarabut|masarat|مسارات|_EXPRESS|_SY\b|MOCK_CARRIER/i;

describe('M2-02a A — carrier-name scrubber', () => {
  it.each([
    ['Babel', null],
    ['بابل', null],
    ['تم التسليم عبر بابل', 'تم التسليم'],
    ['شحنة صلة', 'شحنة'],
    ['Sila-SY', null],
    ['sila.com', null],
    ['Sila-SY.com', null],
    ['سينا', null],
    ['Fatih Cargo', null],
    ['الفاتح للشحن', null],
    ['Delivery Joud', null],
    ['ديليفرو جود', null],
    ['ترابط', null],
    ['Shipment handed to BABEL express hub', 'Shipment handed to hub'],
    ['Out for delivery (SENA Express)', 'Out for delivery'],
    ['وصلت الشحنة إلى مستودع بابل في دمشق', 'وصلت الشحنة إلى مستودع في دمشق'],
  ])('A1/A2: "%s" → %j', (input, expected) => {
    expect(scrubCarrierNames(input)).toBe(expected);
  });

  it('A1: upper and lower case', () => {
    expect(scrubCarrierNames('BABEL')).toBeNull();
    expect(scrubCarrierNames('delivered by sIlA')).toBe('delivered');
  });

  it.each(['موجود', 'المنتج غير موجود', 'جودة عالية', 'صلاة', 'رسالة متواصلة', 'بابلو', 'Babelfish', 'manual check', 'الفاتحة'])(
    'A3: normal text "%s" is untouched',
    (text) => {
      expect(scrubCarrierNames(text)).toBe(text);
    },
  );

  // Seen in the browser check: "Delivered by Babel Express" read as "Delivered by".
  it.each([
    ['Delivered by Babel Express', 'Delivered'],
    ['Shipment sent via Sila', 'Shipment sent'],
    ['Handed over through SENA Express.', 'Handed over.'],
    ['تم التسليم بواسطة بابل', 'تم التسليم'],
    ['خرجت للتوصيل مع الفاتح', 'خرجت للتوصيل'],
    ['تم الشحن من خلال صلة', 'تم الشحن'],
  ])('A5: no word left hanging where a name was removed: "%s" → %j', (input, expected) => {
    expect(scrubCarrierNames(input)).toBe(expected);
  });

  it.each(['Delivered by hand', 'Sent via courier', 'تم التسليم عبر المندوب', 'with care'])(
    'A5: the same words stay when no name was removed: "%s"',
    (text) => {
      expect(scrubCarrierNames(text)).toBe(text);
    },
  );

  it('A2: empty, whitespace and non-text give null', () => {
    expect(scrubCarrierNames('')).toBeNull();
    expect(scrubCarrierNames('   ')).toBeNull();
    expect(scrubCarrierNames(null)).toBeNull();
    expect(scrubCarrierNames(undefined)).toBeNull();
  });

  it('A4: every carrier code and seeded display name in shipping/ is removed', () => {
    expect(CARRIER_CODES.length).toBeGreaterThanOrEqual(6);
    expect(SEEDED_NAMES.length).toBeGreaterThanOrEqual(5);
    for (const name of [...CARRIER_CODES, ...SEEDED_NAMES, ...TYPED_NAMES]) {
      const out = scrubCarrierNames(`Status update from ${name} today`);
      expect(out ?? '').not.toMatch(FORBIDDEN);
      expect(scrubCarrierNames(name)).toBeNull();
    }
  });
});

// ---------------------------------------------------------------- list mapping

let seq = 0;
function rawOrder(over: Record<string, unknown> = {}) {
  seq += 1;
  return {
    id: `o-${seq}`,
    orderNumber: `OMS-${seq}`,
    status: 'processing',
    companyId: CO_A,
    company: { id: CO_A, name: 'Client A' },
    recipientName: 'R',
    recipientPhone: '0944123456',
    city: 'دمشق',
    storeChannel: null,
    currency: 'USD',
    shippingFee: null,
    outboundOrderId: null,
    needsInformation: false,
    importBatchId: null,
    externalReference: null,
    clientReference: null,
    shippingMethod: null,
    shippingProviderCode: null,
    lines: [],
    omsReturns: [],
    outboundOrder: null,
    createdAt: new Date('2026-11-01T10:00:00Z'),
    updatedAt: new Date('2026-11-05T10:00:00Z'),
    approvedAt: new Date('2026-11-02T10:00:00Z'),
    deliveredAt: null,
    outForDeliveryAt: null,
    cancelledAt: null,
    ...over,
  };
}

function line(name: string | null, sku: string, qty: string) {
  return { id: `l-${sku}`, requestedQuantity: new Prisma.Decimal(qty), product: name === null ? null : { sku, name } };
}

function withCarrier(event: Record<string, unknown> | null, provider = ShippingConstants.BABEL_EXPRESS_CODE) {
  return {
    status: 'out_for_delivery',
    outForDeliveryAt: new Date('2026-11-03T08:00:00Z'),
    shippingProviderCode: provider,
    outboundOrderId: 'ob-1',
    outboundOrder: {
      id: 'ob-1',
      orderNumber: 'OUT-1',
      status: 'shipped',
      carrier: 'Babel Express',
      shippingProviderCode: provider,
      shippingServiceId: `${provider}:standard`,
      shippingHubId: 'hub-7',
      shippingMethod: 'carrier',
      trackingNumber: 'AWB123456',
      carrierShipments: [
        {
          id: 'cs-1',
          status: 'created',
          trackingNumber: 'AWB123456',
          externalAwb: 'AWB123456',
          providerCode: provider,
          shippingCost: '3.5',
          currency: 'USD',
          rawResultMeta: null,
          supersededAt: null,
          events: event ? [event] : [],
        },
      ],
    },
  };
}

function serviceFor(rows: ReturnType<typeof rawOrder>[], flagged: string[] = []) {
  const omsOrders = {
    followUpFlagsFor: jest.fn(async () => new Map(flagged.map((id) => [id, { flaggedAt: new Date(), failureCount: 3, threshold: 3 }]))),
    // D-154: the real reader's card for the order's carrier event (the database part has its own test).
    latestStoredMovementFor: jest.fn(async () => {
      const cards = new Map();
      for (const r of rows) {
        const ev = (r.outboundOrder as any)?.carrierShipments?.[0]?.events?.[0];
        if (!ev) continue;
        const row = { id: `ev-${r.id}`, createdAt: ev.eventTimestamp, eventType: ev.eventType ?? '', isCarrierEvent: true, status: 'processed', providerCode: ShippingConstants.BABEL_EXPRESS_CODE, ...ev };
        const [card] = mergeStoredRows([], [row as never]);
        if (card) cards.set(r.id, card);
      }
      return cards;
    }),
    list: jest.fn(async () => ({
      items: rows.map((r) => serializeOmsOrderListItem(r as never)),
      total: rows.length,
      limit: 50,
      offset: 0,
    })),
  };
  // Any database access from the client list itself would hit this empty object and throw.
  const prisma = {} as never;
  return { service: new ClientOmsOrdersService(prisma, omsOrders as never, {} as never), omsOrders };
}

async function listOne(order: ReturnType<typeof rawOrder>) {
  const { service } = serviceFor([order]);
  const res = await service.list(client, {} as never);
  return res.items[0] as Record<string, any>;
}

describe('M2-02a B — latest movement in the client list', () => {
  it('B1 (D-154): a carrier event gives our step name and reason, never the carrier text or location', async () => {
    const item = await listOne(
      rawOrder(
        withCarrier({
          eventDescription: 'فشل تسليم الشحنة - تم الاتصال ورفض الاستلام - قال اتصلوا ببابل',
          originalCarrierStatus: 'DeliveryFailed',
          normalizedStatus: 'delivery_failed',
          eventTimestamp: new Date('2026-11-04T09:30:00Z'),
          locationText: 'Babel hub Aleppo',
        }),
      ),
    );
    expect(item.latestMovement).toEqual({
      source: 'carrier',
      text: 'محاولة تسليم غير ناجحة',
      textEn: 'Unsuccessful delivery attempt',
      reasonAr: 'رفض العميل الاستلام',
      reasonEn: 'The customer refused the delivery',
      code: 'delivery_failed',
      at: '2026-11-04T09:30:00.000Z',
    });
    expect(JSON.stringify(item)).not.toMatch(/hub Aleppo|اتصلوا|فشل تسليم/);
  });

  it('Owner 2026-12-12: the client row has COD and our shipping fee but never the carrier cost', async () => {
    const item = await listOne(rawOrder(withCarrier(null as never)));
    expect(item).not.toHaveProperty('carrierCostUsd');
    expect(JSON.stringify(item)).not.toMatch(/carrierCost|shippingCost/);
    expect(item).toHaveProperty('codAmount');
    expect(item).toHaveProperty('shippingFee');
  });

  it('B2: an event with only a status code gives our step name', async () => {
    const item = await listOne(
      rawOrder(
        withCarrier({
          eventDescription: null,
          originalCarrierStatus: null,
          normalizedStatus: 'out_for_delivery',
          eventTimestamp: new Date('2026-11-04T09:30:00Z'),
          locationText: null,
        }),
      ),
    );
    expect(item.latestMovement).toEqual({
      source: 'carrier',
      text: 'خرجت للتسليم مع المندوب',
      textEn: 'Out for delivery with the courier',
      reasonAr: null,
      reasonEn: null,
      code: 'out_for_delivery',
      at: '2026-11-04T09:30:00.000Z',
    });
  });

  it.each([
    ['an "unknown" event with no text', { eventDescription: null, originalCarrierStatus: null, normalizedStatus: 'unknown' }],
    ['an event whose text is only a brand', { eventDescription: 'Babel Express', originalCarrierStatus: null, normalizedStatus: 'unknown' }],
    ['an event with nothing at all', { eventDescription: null, originalCarrierStatus: null, normalizedStatus: null }],
  ])('B2: %s falls back to the order status', async (_label, ev) => {
    const item = await listOne(
      rawOrder(withCarrier({ ...ev, eventTimestamp: new Date('2026-11-04T09:30:00Z'), locationText: null })),
    );
    expect(item.latestMovement).toEqual({
      source: 'status',
      status: 'out_for_delivery',
      at: new Date('2026-11-03T08:00:00Z'),
    });
  });

  it('B3: no carrier shipment → the current status and the date it was reached', async () => {
    expect((await listOne(rawOrder())).latestMovement).toEqual({
      source: 'status',
      status: 'processing',
      at: new Date('2026-11-02T10:00:00Z'),
    });
    const delivered = await listOne(rawOrder({ status: 'delivered', deliveredAt: new Date('2026-11-06T12:00:00Z') }));
    expect(delivered.latestMovement).toEqual({
      source: 'status',
      status: 'delivered',
      at: new Date('2026-11-06T12:00:00Z'),
    });
  });

  it('B3: a status without its own date uses the last update', async () => {
    const item = await listOne(rawOrder({ status: 'ready_to_ship' }));
    expect(item.latestMovement).toEqual({
      source: 'status',
      status: 'ready_to_ship',
      at: new Date('2026-11-05T10:00:00Z'),
    });
  });

  it('clientLatestMovement is a pure helper over the list item', () => {
    expect(clientLatestMovement({ status: 'processing', statusChangedAt: null, lastCarrierEvent: null } as never, undefined)).toEqual({
      source: 'status',
      status: 'processing',
      at: null,
    });
  });
});

describe('M2-02a B4 — contents', () => {
  it.each([0, 1, 2, 10])('%i lines', async (n) => {
    const lines = Array.from({ length: n }, (_, i) => line(`منتج ${i + 1}`, `SKU-${i + 1}`, '2.0000'));
    const item = await listOne(rawOrder({ lines }));
    expect(item.contents).toHaveLength(n);
    if (n) expect(item.contents[0]).toEqual({ sku: 'SKU-1', name: 'منتج 1', quantity: '2' });
  });

  it('a deleted product keeps its row (name null, shown by SKU on screen)', async () => {
    const item = await listOne(rawOrder({ lines: [{ id: 'l-x', requestedQuantity: new Prisma.Decimal('1'), product: null }] }));
    expect(item.contents).toEqual([{ sku: null, name: null, quantity: '1' }]);
  });
});

describe('M2-02a B5 — nothing about the carrier reaches the client', () => {
  function walk(value: unknown, path: string, out: string[]) {
    if (value === null || value === undefined) return;
    if (value instanceof Date) return;
    if (Array.isArray(value)) return value.forEach((v, i) => walk(v, `${path}[${i}]`, out));
    if (typeof value === 'object') {
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (/carrier(Name|Cost)|provider|shippingCost|quoted|awb|tracking|hub/i.test(k) && (typeof v === 'string' || typeof v === 'number')) {
          out.push(`${path}.${k} (key)`);
        }
        walk(v, `${path}.${k}`, out);
      }
      return;
    }
    if (typeof value === 'string' && (FORBIDDEN.test(value) || value.includes('AWB123456'))) out.push(`${path} = ${value}`);
  }

  it.each([ShippingConstants.BABEL_EXPRESS_CODE, ShippingConstants.SILA_SY_CODE, ShippingConstants.FATIH_CARGO_CODE])(
    'deep scan of a list item shipped with %s',
    async (provider) => {
      const item = await listOne(
        rawOrder({
          ...withCarrier(
            {
              eventDescription: `Delivered by ${provider} (Babel Express)`,
              originalCarrierStatus: 'DELIVERED',
              normalizedStatus: 'delivered',
              eventTimestamp: new Date('2026-11-04T09:30:00Z'),
              locationText: 'ترابط hub',
            },
            provider,
          ),
          lines: [line('عطر', 'SKU-1', '1')],
        }),
      );
      const found: string[] = [];
      walk(item, 'item', found);
      expect(found).toEqual([]);
      expect(item.trackingNumber).toBeNull();
      expect(item.linkedOutboundOrder.trackingNumber).toBeNull();
    },
  );
});

describe('M2-02a B6/B7 — one query, own client only', () => {
  it('B6: a page of 100 orders makes one list call, one flag and one movement lookup, no call per row', async () => {
    const rows = Array.from({ length: 100 }, (_, i) =>
      rawOrder(i % 2 ? withCarrier({ eventDescription: 'x', normalizedStatus: 'in_transit', eventTimestamp: new Date(), locationText: null }) : {}),
    );
    const { service, omsOrders } = serviceFor(rows);
    const res = await service.list(client, {} as never);
    expect(omsOrders.list).toHaveBeenCalledTimes(1);
    expect(omsOrders.followUpFlagsFor).toHaveBeenCalledTimes(1);
    expect(omsOrders.latestStoredMovementFor).toHaveBeenCalledTimes(1);
    expect(res.items).toHaveLength(100);
  });

  it('P-012: a flagged order says needsFollowUp true, the others false; never the count, the threshold or the time', async () => {
    const rows = [{ ...rawOrder({}), id: 'flagged' }, { ...rawOrder({}), id: 'plain' }];
    const { service } = serviceFor(rows as never, ['flagged']);
    const res = await service.list(client, {} as never);
    expect(res.items.map((o) => (o as { needsFollowUp?: unknown }).needsFollowUp)).toEqual([true, false]);
    expect(JSON.stringify(res.items)).not.toMatch(/failureCount|threshold|flaggedAt/);
  });

  it('B7: asking for another client still lists only the signed-in client', async () => {
    const { service, omsOrders } = serviceFor([]);
    await service.list(client, { companyId: CO_B } as never);
    expect((omsOrders.list.mock.calls[0] as unknown[])[1]).toMatchObject({ companyId: CO_A });
  });
});

// PR 2b, not 2a: the tracking panel (getShippingMovement) is Member 1's area until M1-01 merges
// (docs/issues/README.md, 'Avoiding merge conflicts'). Fails on develop today: a title that is only
// a carrier name comes back unchanged. Un-skip in PR 2b and switch that code to scrubCarrierNames.
// M1-01b (D-127): un-skipped; getShippingMovement now uses the shared scrubCarrierNames.
describe('M2-02a B8 — tracking history uses the same scrubber (PR 2b)', () => {
  it('brand-only titles become empty, not the brand; normal words stay', async () => {
    const omsOrders = {
      getShippingMovement: jest.fn(async () => ({
        providerName: 'Babel Express',
        providerCode: 'BABEL_EXPRESS',
        awb: 'AWB1',
        statusLabel: 'Babel',
        events: [
          { title: 'بابل', notes: 'المنتج غير موجود' },
          { title: 'تم التسليم عبر بابل', notes: null },
        ],
      })),
    };
    const service = new ClientOmsOrdersService({} as never, omsOrders as never, {} as never);
    const res = (await service.getShippingMovement(client, 'o-1')) as Record<string, any>;
    expect(res.providerName).toBeNull();
    expect(res.awb).toBeNull();
    expect(res.statusLabel ?? '').not.toMatch(FORBIDDEN);
    expect(res.events[0].title ?? '').not.toMatch(FORBIDDEN);
    expect(res.events[0].notes).toBe('المنتج غير موجود');
    // M1-01b (D-127): the shared scrubber also drops the linking word left dangling at the end
    // ("تم التسليم عبر بابل" -> "تم التسليم", the same result the scrubber's own case on line 36 pins).
    expect(res.events[1].title).toBe('تم التسليم');
    expect(readFileSync(join(__dirname, 'client-oms-orders.service.ts'), 'utf8')).toContain('scrubCarrierNames');
  });
});

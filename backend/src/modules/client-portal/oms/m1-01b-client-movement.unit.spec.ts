/** M1-01b U8 (D-127.5): the client sees movement labels only. Mocks only. */
import { labelLiveEvents, mergeStoredRows } from '../../shipping/movement-events';
import { stripFailedAttemptComments } from '../shared/client-payload-scrub';
import { ClientOmsOrdersService } from './client-oms-orders.service';

const client = { clientId: 'c-1', companyId: 'co-1', userId: 'u-1' } as never;
const at = (d: number) => new Date(`2026-12-0${d}T10:00:00Z`);

/** What the admin API builds (labels + raw text + staff comment + not-applied flags). */
function adminResult() {
  const rows = [
    {
      id: 'r1',
      createdAt: at(1),
      eventTimestamp: at(1),
      eventType: 'OutForDelivery',
      providerCode: 'BABEL_EXPRESS',
      normalizedStatus: 'out_for_delivery',
      originalCarrierStatus: 'OutForDelivery',
      eventDescription: 'خرجت الشحنة للتسليم مع مندوب بابل',
      locationText: 'فرع بابل - حمص',
      notes: 'ملاحظة بابل الخاصة',
      isCarrierEvent: true,
      sourceType: 'webhook',
      status: 'processed',
    },
    {
      id: 'r2',
      createdAt: at(2),
      eventTimestamp: at(2),
      eventType: 'Delivered',
      providerCode: 'BABEL_EXPRESS',
      normalizedStatus: 'delivered',
      originalCarrierStatus: 'Delivered',
      eventDescription: 'تم تسليم الشحنة (stored only, switch off)',
      isCarrierEvent: true,
      sourceType: 'webhook',
      status: 'ignored_carrier_disabled',
    },
    {
      id: 'r3',
      createdAt: at(3),
      eventTimestamp: at(3),
      eventType: 'staff_entry',
      providerCode: 'BABEL_EXPRESS',
      normalizedStatus: 'contacted_no_answer',
      eventDescription: 'تم التواصل مع العميل ولم يتم الرد',
      notes: 'STAFF-ONLY-COMMENT the customer is rude',
      isCarrierEvent: false,
      sourceType: 'staff',
      status: 'processed',
    },
    {
      id: 'r4',
      createdAt: at(4),
      eventTimestamp: at(4),
      eventType: 'Delivered',
      providerCode: 'BABEL_EXPRESS',
      normalizedStatus: 'delivered',
      originalCarrierStatus: 'Delivered',
      eventDescription: 'catch-up text',
      isCarrierEvent: true,
      sourceType: 'poll',
      status: 'recorded_store_only',
    },
  ];
  return {
    providerName: 'Babel Express',
    providerCode: 'BABEL_EXPRESS',
    awb: 'AWB-1',
    statusLabel: 'Babel raw status',
    canAddEntry: true,
    staffLabels: [{ key: 'contacted_no_answer' }],
    events: mergeStoredRows(labelLiveEvents('BABEL_EXPRESS', []), rows),
  };
}

describe('M1-01b U8 client movement: label only', () => {
  it('M1-01b U8 carrier entries show the label, never the raw text, location, note, code, carrier name or code', async () => {
    const omsOrders = { getShippingMovement: jest.fn(async () => adminResult()) };
    const service = new ClientOmsOrdersService({} as never, omsOrders as never, {} as never);
    const res = (await service.getShippingMovement(client, 'o-1')) as Record<string, any>;
    const text = JSON.stringify(res);

    for (const forbidden of [
      'بابل',
      'Babel',
      'BABEL',
      'مندوب بابل',
      'حمص',
      'ملاحظة',
      'catch-up text',
      'stored only',
      'OutForDelivery',
      'AWB-1',
    ]) {
      expect(text).not.toContain(forbidden);
    }
    const out = res.events.find((e: any) => e.titleKey === undefined && e.title === 'خرجت للتسليم مع المندوب');
    expect(out).toBeDefined();
    expect(out.labelEn).toBe('Out for delivery with the courier');
    expect(out.notes).toBeNull();
    expect(out.location).toBeNull();
    expect(out.originalDescription).toBeNull();
    expect(out.code).toBeNull();
    expect(res.awb).toBeNull();
    expect(res.providerName).toBeNull();
    expect(res.providerCode).toBeNull();
    // Staff-only fields never reach the client.
    expect(text).not.toContain('staffLabels');
    expect(text).not.toContain('canAddEntry');
    expect(text).not.toContain('entryId');
    expect(text).not.toContain('recordedOnly');
    expect(text).not.toContain('sourceKind');
    // The old response shape is kept (Member 2's latest-movement column and older clients).
    expect(Object.keys(res).sort()).toEqual(expect.arrayContaining(['awb', 'events', 'providerCode', 'providerName', 'statusLabel']));
    for (const e of res.events) expect(Object.keys(e)).toEqual(expect.arrayContaining(['timestamp', 'title', 'notes', 'source', 'color']));
  });

  it.each(['تم تكوين شحنة متابعة', 'في مركز الناقل', 'money_received', 'سمع بابل وفصل الاتصال'])(
    'D-154 no visible step: the carrier status "%s" and any unknown field never reach the client',
    async (statusLabel) => {
      const answer = { ...adminResult(), statusLabel, rawPayload: { note: statusLabel }, events: [], message: 'لا توجد بيانات من الناقل' };
      const service = new ClientOmsOrdersService({} as never, { getShippingMovement: jest.fn(async () => answer) } as never, {} as never);
      const res = (await service.getShippingMovement(client, 'o-1')) as Record<string, any>;
      expect(res.statusLabel).toBeUndefined();
      expect(JSON.stringify(res)).not.toContain(statusLabel);
      expect(JSON.stringify(res)).not.toMatch(/الناقل|rawPayload/);
    },
  );

  it('M1-01b U8 a stored-only carrier entry (switch off, catch-up sync) is hidden from the client', async () => {
    const omsOrders = { getShippingMovement: jest.fn(async () => adminResult()) };
    const service = new ClientOmsOrdersService({} as never, omsOrders as never, {} as never);
    const res = (await service.getShippingMovement(client, 'o-1')) as Record<string, any>;
    // Applied carrier entry + staff entry only (4 stored rows, 2 of them recorded only).
    expect(res.events).toHaveLength(2);
    expect(res.events.map((e: any) => e.title)).toEqual(['تم التواصل مع العميل ولم يتم الرد', 'خرجت للتسليم مع المندوب']);
    // The delivered entry that was only stored never becomes the status label.
    expect(res.statusLabel).toBe('تم التواصل مع العميل ولم يتم الرد');
  });

  it('M1-01b U8 a staff entry shows its label; its comment never reaches the client', async () => {
    const omsOrders = { getShippingMovement: jest.fn(async () => adminResult()) };
    const service = new ClientOmsOrdersService({} as never, omsOrders as never, {} as never);
    const res = (await service.getShippingMovement(client, 'o-1')) as Record<string, any>;
    expect(JSON.stringify(res)).not.toContain('STAFF-ONLY-COMMENT');
    const staff = res.events.find((e: any) => e.source === 'emdad');
    expect(staff).toEqual(
      expect.objectContaining({ title: 'تم التواصل مع العميل ولم يتم الرد', labelEn: 'Contacted the customer, no answer', notes: null }),
    );
  });

  it('M1-01b U8 order.movement_entry comments are stripped from the client timeline, exactly like failed attempts', async () => {
    const payload = {
      eventType: 'order.movement_entry',
      payload: { labelKey: 'delivery_postponed', comment: 'STAFF-ONLY-COMMENT', actor: { id: 'u9' } },
    };
    const omsOrders = {
      timeline: jest.fn(async () => [
        payload,
        { eventType: 'order.failed_attempt', payload: { comment: 'STAFF-ONLY-COMMENT' } },
        { eventType: 'order.status_changed', payload: { comment: 'a normal comment' } },
      ]),
    };
    const service = new ClientOmsOrdersService({} as never, omsOrders as never, {} as never);
    const res = (await service.timeline(client, 'o-1')) as any[];
    expect(JSON.stringify(res)).not.toContain('STAFF-ONLY-COMMENT');
    expect(res[0].payload.labelKey).toBe('delivery_postponed');
    // Other events keep their comment.
    expect(res[2].payload.comment).toBe('a normal comment');
  });

  it('M1-01b U8 the order detail timeline has no staff comment and no carrier payload (code, AWB, raw text)', async () => {
    const omsOrders = {
      followUpFlagsFor: jest.fn(async () => new Map()),
      findById: jest.fn(async () => ({
        id: 'o-1',
        status: 'out_for_delivery',
        timeline: [
          { id: 'e1', eventType: 'carrier.tracking.in_transit', payload: { providerCode: 'BABEL_EXPRESS', awb: 'AWB-9', notes: 'raw' } },
          { id: 'e2', eventType: 'order.movement_entry', payload: { labelKey: 'delivery_postponed', comment: 'STAFF-ONLY-COMMENT' } },
          { id: 'e3', eventType: 'order.failed_attempt', payload: { comment: 'STAFF-ONLY-COMMENT' } },
        ],
      })),
    };
    const service = new ClientOmsOrdersService({} as never, omsOrders as never, {} as never);
    const res = (await service.findOne(client, 'o-1')) as Record<string, any>;
    const text = JSON.stringify(res.timeline);
    for (const leaked of ['BABEL_EXPRESS', 'AWB-9', 'raw', 'STAFF-ONLY-COMMENT']) expect(text).not.toContain(leaked);
    expect(res.timeline.map((e: any) => e.eventType)).toEqual([
      'carrier.tracking.in_transit',
      'order.movement_entry',
      'order.failed_attempt',
    ]);
  });

  it('M1-01b U8 stripFailedAttemptComments (old export name) also strips movement-entry comments, nested', () => {
    const out = stripFailedAttemptComments({
      events: [{ event_type: 'order.movement_entry', metadata: { comment: 'secret', labelKey: 'x' }, comment: 'secret' }],
    });
    expect(JSON.stringify(out)).not.toContain('secret');
    expect(JSON.stringify(out)).toContain('labelKey');
  });
});

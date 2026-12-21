/**
 * P-010 (client 2026-12-20; D-152, owner 2026-12-21): "تم ايقاف الشحنة" (Babel) or "تم الغاء الشحنة" (Joud) is
 * "a sub-status INSIDE the return". Neither carrier sends it by webhook: it is only polled, and a poll never
 * changed an order (D-127), so the label said "marked as a return" while the order stayed out for delivery.
 *
 * Built from real production orders (read 2026-12-21):
 * - OMS-2026-11084: polled stop, nothing decided since: must enter the return.
 * - OMS-2026-10822: polled "تم تكوين شحنة الاعادة", the webhook never came (13 of 112): must enter the return.
 * - OMS-2026-10980: the same polled answer, but staff undid the return 5 hours later and Babel still repeats it:
 *   must NOT go back.
 * - 5 of 826 stopped parcels continued under a new waybill: staff are told.
 */
import { BabelExpressAdapter } from './providers/babel-express/babel-express.adapter';
import { mapJoudStatusToNormalized } from './providers/delivery-joud/delivery-joud.mapper';
import { confirmPolledReturnSteps, mergeStoredRows, type MovementRow } from './movement-events';
import { movementLabel, returnStepLabel } from './movement-labels';
import { polledReturnStep } from './polled-return-step';
import type { NormalizedTrackingEvent } from './shipping-provider.interface';
import { BABEL_EXPRESS_CODE, DELIVERY_JOUD_CODE } from './shipping.constants';
import { ShippingTrackingService } from './shipping-tracking.service';

const STOP_AT = new Date('2026-12-19T13:38:00Z');
const STOP_TEXT = 'تم ايقاف الشحنة';

type Row = Record<string, any>;

/** Small in-memory store: only the queries the tracking service makes for these events. */
function setup(over: {
  status?: string;
  rows?: Row[];
  orderEvents?: Array<{ eventType: string; createdAt: Date }>;
  activeReturn?: Row | null;
  provider?: string;
}) {
  const provider = over.provider ?? BABEL_EXPRESS_CODE;
  const rows: Row[] = [...(over.rows ?? [])];
  const orderEvents = over.orderEvents ?? [];
  const order: Row = {
    id: 'oms-1',
    orderNumber: 'OMS-1',
    companyId: 'c1',
    createdBy: 'u1',
    outboundOrderId: 'out-1',
    status: over.status ?? 'out_for_delivery',
    carrierUpdatesDisabledAt: null,
  };
  const outbound = { id: 'out-1', status: 'out_for_delivery', companyId: 'c1', omsOrder: order };
  const eq = (row: Row, where: Row): boolean =>
    Object.entries(where).every(([k, v]) => {
      if (k === 'OR') return (v as Row[]).some((w) => eq(row, w));
      if (v && typeof v === 'object' && !(v instanceof Date)) {
        if ('in' in v) return (v.in as unknown[]).includes(row[k]);
        if ('gt' in v) return row[k] && +new Date(row[k]) > +new Date(v.gt);
        return true;
      }
      if (v instanceof Date) return row[k] && +new Date(row[k]) === +v;
      return (row[k] ?? null) === (v ?? null);
    });
  const prisma: any = {
    shippingProvider: { findUnique: jest.fn().mockResolvedValue({ webhooksEnabled: true }) },
    carrierShipmentEvent: {
      findFirst: jest.fn(async ({ where }: any) => [...rows].reverse().find((r) => eq(r, where)) ?? null),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn(async ({ data }: any) => {
        rows.push({ id: `r${rows.length + 1}`, createdAt: new Date(), ...data });
      }),
    },
    carrierShipment: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'cs-1',
        providerCode: provider,
        status: 'created',
        supersededAt: null,
        trackingNumber: 'AWB-1',
        externalAwb: 'AWB-1',
        rawResultMeta: {},
        originalCarrierStatus: null,
        outboundOrder: outbound,
      }),
      update: jest.fn(),
    },
    omsOrder: { findFirst: jest.fn(), update: jest.fn() },
    omsReturn: {
      findFirst: jest.fn(async ({ where }: any) =>
        where?.status === 'cancelled' ? null : (over.activeReturn ?? null),
      ),
    },
    omsOrderEvent: {
      create: jest.fn(),
      findFirst: jest.fn(async ({ where }: any) => orderEvents.find((e) => eq(e, { ...where, omsOrderId: undefined })) ?? null),
    },
    carrierCostChange: { findMany: jest.fn().mockResolvedValue([]), create: jest.fn() },
    user: { findMany: jest.fn().mockResolvedValue([{ id: 'admin-1' }]) },
    notification: { createMany: jest.fn() },
  };
  const autoReturn: any = {
    processCarrierReturnEvent: jest.fn(async () => {
      order.status = 'return_pending_receipt';
      return { success: true };
    }),
  };
  const service = new ShippingTrackingService(
    prisma,
    { get: jest.fn() } as never,
    autoReturn,
    { emitOmsOrderEvent: jest.fn() } as never,
    { decrypt: (s: string) => s } as never,
  );
  return { service, prisma, autoReturn, rows, order };
}

/** Babel's poll answer for a stopped parcel: the shipment keeps the code ArrivedToHub, the last update is the stop. */
const babelPoll = (over: Partial<NormalizedTrackingEvent> = {}): NormalizedTrackingEvent => ({
  providerCode: BABEL_EXPRESS_CODE,
  awb: 'AWB-1',
  eventType: 'ArrivedToHub',
  originalCarrierStatus: 'ArrivedToHub',
  normalizedStatus: 'in_transit',
  carrierReturnStage: 'return_created',
  eventDescription: STOP_TEXT,
  carrierStateText: 'بانتظار الاعادة الى المرسل',
  timestamp: STOP_AT,
  sourceType: 'poll',
  costSource: 'poll',
  isCarrierEvent: true,
  rawPayload: { n: Math.random() },
  ...over,
});

const joudPoll = (over: Partial<NormalizedTrackingEvent> = {}): NormalizedTrackingEvent => ({
  providerCode: DELIVERY_JOUD_CODE,
  awb: 'AWB-1',
  eventType: 'canceled',
  originalCarrierStatus: 'canceled',
  normalizedStatus: 'cancelled',
  eventDescription: 'canceled',
  sourceType: 'poll',
  costSource: 'poll',
  isCarrierEvent: true,
  rawPayload: { n: Math.random() },
  ...over,
});

const storedStop = (over: Row = {}): Row => ({
  id: 'old-1',
  providerCode: BABEL_EXPRESS_CODE,
  awb: 'AWB-1',
  originalCarrierStatus: 'ArrivedToHub',
  normalizedStatus: 'in_transit',
  eventDescription: STOP_TEXT,
  locationText: null,
  eventTimestamp: STOP_AT,
  createdAt: new Date('2026-12-19T13:50:00Z'),
  sourceType: 'poll',
  status: 'recorded_store_only',
  payloadHash: 'x',
  ...over,
});

describe('P-010 D-152: a polled Babel / Joud stop puts the order in returns', () => {
  it('a Babel stop on an order out for delivery starts the return (OMS-2026-11084)', async () => {
    const { service, autoReturn, rows } = setup({});
    const res = await service.processTrackingEvent(babelPoll());
    expect(res.action).toBe('carrier_return_return_created');
    expect(autoReturn.processCarrierReturnEvent).toHaveBeenCalledWith(
      expect.objectContaining({ omsOrderId: 'oms-1', stage: 'return_created', timestamp: STOP_AT }),
    );
    expect(rows[0]).toMatchObject({ status: 'processed', sourceType: 'poll', normalizedStatus: 'return_created' });
    expect(rows[0].needsReview ?? false).toBe(false);
  });

  it('a Joud cancel does the same (Joud has no webhook at all)', async () => {
    const { service, autoReturn, rows } = setup({ provider: DELIVERY_JOUD_CODE });
    const res = await service.processTrackingEvent(joudPoll());
    expect(res.action).toBe('carrier_return_return_created');
    expect(autoReturn.processCarrierReturnEvent).toHaveBeenCalledTimes(1);
    expect(movementLabel(DELIVERY_JOUD_CODE, rows[0].originalCarrierStatus, rows[0].normalizedStatus).ar).toBe(
      'تم إيقاف الشحنة وتحديدها كمرتجع',
    );
  });

  it('a polled return shipment whose webhook never came starts the return (OMS-2026-10822)', async () => {
    const { service, autoReturn } = setup({});
    await service.processTrackingEvent(
      babelPoll({ originalCarrierStatus: 'CreatedFollowupShipment', normalizedStatus: 'return_created', eventDescription: 'تم تكوين شحنة الاعادة' }),
    );
    expect(autoReturn.processCarrierReturnEvent).toHaveBeenCalledTimes(1);
  });

  it('an order already stuck when this is released enters the return on the next identical poll', async () => {
    const { service, autoReturn, rows } = setup({ rows: [storedStop()] });
    const res = await service.processTrackingEvent(babelPoll());
    expect(res.action).toBe('carrier_return_return_created');
    expect(autoReturn.processCarrierReturnEvent).toHaveBeenCalledTimes(1);
    expect(rows).toHaveLength(2);
  });

  it('the same poll again changes nothing and stores nothing', async () => {
    const { service, autoReturn, rows } = setup({});
    await service.processTrackingEvent(babelPoll());
    const again = await service.processTrackingEvent(babelPoll());
    expect(again.action).toBe('skipped_duplicate');
    expect(autoReturn.processCarrierReturnEvent).toHaveBeenCalledTimes(1);
    expect(rows).toHaveLength(1);
  });

  it('no carrier fee is ever read from a poll', async () => {
    const { service, prisma } = setup({});
    await service.processTrackingEvent(babelPoll({ rawPayload: { cost: 5 }, ...({ shippingCost: 5, currency: 'USD' } as object) }));
    for (const [arg] of prisma.carrierShipment.update.mock.calls) expect(arg.data).not.toHaveProperty('shippingCost');
    expect(prisma.carrierCostChange.create).not.toHaveBeenCalled();
  });
});

describe('P-010 D-152: a staff decision is never overturned by an old poll answer', () => {
  it.each([
    'return.undo_confirmed',
    'oms.out_for_delivery_resumed',
    'return.rollback_to_out_for_delivery',
    'return.rollback_to_ready_to_ship',
    'oms.delivery_reverted',
    'oms_return.rejected',
    'oms_return.completed',
    'return.warehouse_confirmed',
  ])('%s after the stop: the order stays where staff put it (OMS-2026-10980)', async (eventType) => {
    const { service, autoReturn, rows } = setup({
      rows: [storedStop()],
      orderEvents: [{ eventType, createdAt: new Date(+STOP_AT + 5 * 3_600_000) }],
    });
    const res = await service.processTrackingEvent(babelPoll());
    expect(res.action).toBe('skipped_same_as_last_entry');
    expect(autoReturn.processCarrierReturnEvent).not.toHaveBeenCalled();
    expect(rows).toHaveLength(1);
  });

  it('a NEW stop after the staff decision starts the return again', async () => {
    const { service, autoReturn } = setup({
      orderEvents: [{ eventType: 'oms.out_for_delivery_resumed', createdAt: new Date(+STOP_AT - 3_600_000) }],
    });
    await service.processTrackingEvent(babelPoll());
    expect(autoReturn.processCarrierReturnEvent).toHaveBeenCalledTimes(1);
  });

  it('a poll without its own time (Joud) never overturns any staff decision', async () => {
    const { service, autoReturn } = setup({
      provider: DELIVERY_JOUD_CODE,
      orderEvents: [{ eventType: 'oms.out_for_delivery_resumed', createdAt: new Date('2026-12-01T00:00:00Z') }],
    });
    const res = await service.processTrackingEvent(joudPoll());
    expect(res.action).toBe('poll_stored_only');
    expect(autoReturn.processCarrierReturnEvent).not.toHaveBeenCalled();
  });

  it('the courier went out again (webhook) after the stop: the old stop is stored only', async () => {
    const { service, autoReturn } = setup({
      rows: [
        storedStop({
          id: 'w1',
          carrierShipmentId: 'cs-1',
          isCarrierEvent: true,
          sourceType: 'webhook',
          status: 'processed',
          normalizedStatus: 'out_for_delivery',
          eventDescription: 'خرجت الشحنة للتسليم',
          eventTimestamp: new Date(+STOP_AT + 3_600_000),
        }),
      ],
    });
    const res = await service.processTrackingEvent(babelPoll());
    expect(res.action).toBe('poll_stored_only');
    expect(autoReturn.processCarrierReturnEvent).not.toHaveBeenCalled();
  });

  it.each(['delivered', 'returned', 'ready_to_ship'])('an order that is %s is never moved', async (status) => {
    const { service, autoReturn } = setup({ status });
    await service.processTrackingEvent(babelPoll());
    expect(autoReturn.processCarrierReturnEvent).not.toHaveBeenCalled();
  });
});

describe('P-010 D-152: the hand-back lets the warehouse start receiving', () => {
  const handBack = () =>
    babelPoll({
      originalCarrierStatus: 'ReturnedToSender',
      normalizedStatus: 'returned_to_sender',
      carrierReturnStage: 'returned_to_sender',
      eventDescription: 'تم تسليم الشحنة الى المرسل',
      carrierStateText: 'تمت الاعادة الى المرسل',
    });

  it('a polled hand-back advances a return that is waiting (its webhook was missed: 4 of 29)', async () => {
    const { service, autoReturn } = setup({ status: 'return_pending_receipt', activeReturn: { carrierReturnStage: 'return_created' } });
    await service.processTrackingEvent(handBack());
    expect(autoReturn.processCarrierReturnEvent).toHaveBeenCalledWith(expect.objectContaining({ stage: 'returned_to_sender' }));
  });

  it('once the webhook already said it, the poll changes nothing', async () => {
    const { service, autoReturn } = setup({ status: 'return_pending_receipt', activeReturn: { carrierReturnStage: 'returned_to_sender' } });
    expect((await service.processTrackingEvent(handBack())).action).toBe('poll_stored_only');
    expect(autoReturn.processCarrierReturnEvent).not.toHaveBeenCalled();
  });

  it('an older step never moves a waiting return backwards', async () => {
    const { service, autoReturn } = setup({ status: 'return_pending_receipt', activeReturn: { carrierReturnStage: 'returned_to_sender' } });
    await service.processTrackingEvent(babelPoll());
    expect(autoReturn.processCarrierReturnEvent).not.toHaveBeenCalled();
  });
});

describe('P-010 D-152: which polled answers are a return step', () => {
  it('a lost parcel is never a return, even when Babel only says so in the shipment state', () => {
    expect(polledReturnStep(babelPoll({ carrierStateText: 'شحنة ضائعة' }))).toBeNull();
    expect(polledReturnStep(joudPoll({ notes: 'ملغي - مفقود' }))).toBeNull();
  });

  it('webhooks and the other carriers are untouched by this rule', () => {
    expect(polledReturnStep(babelPoll({ sourceType: 'webhook', costSource: undefined }))).toBeNull();
    for (const providerCode of ['SILA_SY', 'FATIH_CARGO', 'SENA_EXPRESS']) {
      expect(polledReturnStep(babelPoll({ providerCode, normalizedStatus: 'cancelled' }))).toBeNull();
    }
  });

  it('every other Babel or Joud poll stays store-only', async () => {
    const { service, autoReturn } = setup({});
    const res = await service.processTrackingEvent(
      babelPoll({ carrierReturnStage: undefined, eventDescription: 'وصلت الشحنة الى نقطة التحويل', carrierStateText: 'فشل التسليم' }),
    );
    expect(res.action).toBe('poll_stored_only');
    expect(autoReturn.processCarrierReturnEvent).not.toHaveBeenCalled();
    expect(polledReturnStep(joudPoll({ normalizedStatus: 'delivery_failed', originalCarrierStatus: 'rejected' }))).toBeNull();
  });
});

describe('P-010 D-152: what the Babel poll says', () => {
  const adapterFor = (tracking: unknown) =>
    new BabelExpressAdapter({ post: jest.fn().mockResolvedValue({ status: 'success', tracking }) } as never);
  const poll = (tracking: unknown) => adapterFor(tracking).pollTracking({ username: 'u', password: 'p' }, 'AWB-1');

  it('a stop (last update Cancelled, shipment code ArrivedToHub) carries the return stage and its own time', async () => {
    const ev = await poll({
      shipmentStatus: { code: 'ArrivedToHub', text: 'بانتظار الاعادة الى المرسل' },
      isDelivered: true,
      updates: [{ code: 'Cancelled', text: STOP_TEXT, time: +STOP_AT / 1000 }],
    });
    expect(ev).toMatchObject({ carrierReturnStage: 'return_created', carrierStateText: 'بانتظار الاعادة الى المرسل', timestamp: STOP_AT });
    expect(ev?.normalizedStatus).not.toBe('delivered');
  });

  it('a parcel that continues under a new waybill is not a return', async () => {
    const ev = await poll({
      shipmentStatus: { code: 'CreatedFollowupShipment', text: 'تم متابعة الشحنة تحت بوليصة شحن جديدة' },
      updates: [
        { code: 'Cancelled', text: STOP_TEXT, time: 1 },
        { code: 'CreatedFollowupShipment', text: 'تم اكمال الشحنة ببوليصة جديدة', time: 2 },
      ],
    });
    expect(ev?.carrierReturnStage).toBeUndefined();
  });

  it('an ordinary hub arrival is not a return, and an update without a time gets no invented one', async () => {
    const ev = await poll({ shipmentStatus: { code: 'ArrivedToHub', text: 'فشل التسليم' }, updates: [{ code: 'ArrivedToHub', text: 'وصلت الشحنة الى نقطة التحويل' }] });
    expect(ev?.carrierReturnStage).toBeUndefined();
    expect(ev?.timestamp).toBeUndefined();
  });
});

describe('P-010 D-152: a stopped parcel that continues under a new waybill', () => {
  const followup = (): NormalizedTrackingEvent => ({
    ...babelPoll({ carrierReturnStage: undefined, carrierStateText: undefined }),
    eventType: 'CreatedFollowupShipment',
    originalCarrierStatus: 'CreatedFollowupShipment',
    normalizedStatus: 'unknown',
    eventDescription: 'تم تكوين شحنة متابعة',
    notes: 'receiverChange',
    sourceType: 'webhook',
    costSource: 'webhook',
    rawPayload: { details: { followupType: 'receiverChange', newAwb: 'AWB-2' } },
  });

  it('staff are told when the order is waiting for a return that will not come', async () => {
    const { service, prisma, rows } = setup({ status: 'return_pending_receipt' });
    const res = await service.processTrackingEvent(followup());
    expect(res.action).toBe('continues_under_new_waybill_flagged');
    expect(res.message).toContain('AWB-2');
    expect(rows[0].needsReview).toBe(true);
    expect(prisma.omsOrder.update).not.toHaveBeenCalled();
  });

  it('an order still out for delivery is not flagged (unchanged)', async () => {
    const { service, rows } = setup({});
    await service.processTrackingEvent(followup());
    expect(rows[0].needsReview ?? false).toBe(false);
  });
});

describe('P-010 D-152: the timeline of an order whose return started', () => {
  const row = (over: Partial<MovementRow> & { id: string }): MovementRow =>
    ({
      eventType: 'ArrivedToHub',
      providerCode: BABEL_EXPRESS_CODE,
      originalCarrierStatus: 'ArrivedToHub',
      normalizedStatus: 'in_transit',
      eventDescription: STOP_TEXT,
      eventTimestamp: STOP_AT,
      createdAt: STOP_AT,
      processedAt: STOP_AT,
      locationText: null,
      notes: null,
      sourceType: 'poll',
      isCarrierEvent: true,
      status: 'recorded_store_only',
      ...over,
    }) as MovementRow;
  const stopOf = (events: ReturnType<typeof mergeStoredRows>) => events.filter((e) => e.labelKey === 'shipment_stopped_return');

  it('the stop loses "not applied" once the order is in returns, so the client sees it too (60 real orders)', () => {
    const events = mergeStoredRows([], [row({ id: 'a' })]);
    expect(stopOf(events)[0].recordedOnly).toBe(true);
    for (const status of ['return_pending_receipt', 'returned']) {
      expect(stopOf(confirmPolledReturnSteps(events, status))[0].recordedOnly).toBe(false);
    }
  });

  it('it stays "not applied" when staff undid the return, or the order was never in returns', () => {
    const events = mergeStoredRows([], [row({ id: 'a' })]);
    for (const status of ['out_for_delivery', 'delivered']) {
      expect(stopOf(confirmPolledReturnSteps(events, status))[0].recordedOnly).toBe(true);
    }
  });

  it('one stop is shown once: a second stored copy is not confirmed next to an applied one', () => {
    const events = mergeStoredRows(
      [],
      [row({ id: 'a', status: 'processed', normalizedStatus: 'return_created' }), row({ id: 'b', eventTimestamp: new Date(+STOP_AT - 86_400_000) })],
    );
    const shown = stopOf(confirmPolledReturnSteps(events, 'returned')).filter((e) => !e.recordedOnly);
    expect(shown).toHaveLength(1);
  });

  it('an event stored for another reason (updates switched off) is never confirmed', () => {
    const events = mergeStoredRows([], [row({ id: 'a', status: 'ignored_updates_disabled' })]);
    expect(stopOf(confirmPolledReturnSteps(events, 'returned'))[0].recordedOnly).toBe(true);
  });

  it('a hand-back is confirmed only when the return really is received', () => {
    const events = mergeStoredRows([], [row({ id: 'a', originalCarrierStatus: 'ReturnedToSender', eventDescription: 'تم تسليم الشحنة الى المرسل' })]);
    expect(confirmPolledReturnSteps(events, 'return_pending_receipt')[0].recordedOnly).toBe(true);
    expect(confirmPolledReturnSteps(events, 'returned')[0].recordedOnly).toBe(false);
  });
});

describe('P-010 the admin Orders list ("آخر حالة لدى الناقل")', () => {
  const stop = { labelKey: 'shipment_stopped_return' };
  const cancel = { labelKey: 'generic_cancelled' };

  it('return steps are named in our words, never "delivered to the sender" or "cancelled"', () => {
    expect(returnStepLabel('return_pending_receipt', stop)?.ar).toBe('تم إيقاف الشحنة وتحديدها كمرتجع');
    expect(returnStepLabel('returned', { labelKey: 'babel_returned_to_warehouse' })?.ar).toBe('تم استلام المرتجع في المستودع');
    expect(returnStepLabel('return_pending_receipt', cancel)?.ar).toBe('تم إيقاف الشحنة وتحديدها كمرتجع');
  });

  it('every other carrier text is left as it is', () => {
    expect(returnStepLabel('out_for_delivery', { labelKey: 'babel_out_for_delivery' })).toBeNull();
    expect(returnStepLabel('ready_to_ship', cancel)).toBeNull();
    expect(returnStepLabel('out_for_delivery', { ...cancel, cancelKeepsLabel: true })).toBeNull();
    expect(returnStepLabel('delivered', cancel)).toBeNull();
  });
});

describe('Joud statuses (the Olivery platform codes; five of them seen in production)', () => {
  it.each([
    ['waiting', 'unknown'],
    ['picked_up', 'in_transit'],
    ['in_branch', 'in_transit'],
    ['to_branch', 'in_transit'],
    ['in_progress', 'out_for_delivery'],
    ['out_for_delivery', 'out_for_delivery'],
    ['delivered', 'delivered'],
    ['money_received', 'unknown'],
    ['rejected', 'delivery_failed'],
    ['rejected_after_arrival', 'delivery_failed'],
    ['reschedule', 'unknown'],
    ['canceled', 'cancelled'],
    ['تم الغاء الشحنة', 'cancelled'],
    ['ready_for_return', 'returning_to_sender'],
    ['returned_in_progress', 'returning_to_sender'],
    ['branch_returned', 'returning_to_sender'],
    ['returned_delivered', 'returned_to_sender'],
    ['completed_returned', 'returned_to_sender'],
    ['undelivered', 'delivery_failed'],
  ])('%s is %s', (code, expected) => {
    expect(mapJoudStatusToNormalized(code)).toBe(expected);
  });

  it('a return is never labelled as delivered, also on the live timeline (no normalized status)', () => {
    for (const code of ['returned_delivered', 'completed_returned', 'branch_returned', 'out_for_delivery', 'in_progress']) {
      expect(movementLabel(DELIVERY_JOUD_CODE, code, undefined, code).key).not.toBe('generic_delivered');
    }
    expect(movementLabel(DELIVERY_JOUD_CODE, 'in_progress', 'unknown', 'in_progress').key).toBe('generic_out_for_delivery');
    expect(movementLabel(DELIVERY_JOUD_CODE, 'delivered', undefined, 'delivered').key).toBe('generic_delivered');
  });
});

describe('Neon final review: Joud rows stored before the code table', () => {
  it.each([
    ['returned_delivered', 'generic_returned_to_sender'],
    ['completed_returned', 'generic_returned_to_sender'],
    ['out_for_delivery', 'generic_out_for_delivery'],
    ['undelivered', 'generic_delivery_failed'],
    ['delivered', 'generic_delivered'],
  ])('%s stored as "delivered" is named by its own code', (code, key) => {
    expect(movementLabel('DELIVERY_JOUD', code, 'delivered', code).key).toBe(key);
  });
});

/**
 * D-143: `SettlementsService.editAmounts` on a fake transaction. What is saved for each field: the
 * line, the totals, the COD record (an audited correction of the difference) and the order, the
 * settlement event and the finance audit, all with the reason. Settled and cancelled are refused.
 */
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { InvalidStateException } from '../../common/errors/domain-exceptions';
import { SETTLEMENT_ACTIONS, SettlementsService } from './settlements.service';

const D = (v: string | number) => new Prisma.Decimal(v);

type Row = Record<string, unknown>;

function omsLine(over: Row = {}): Row {
  return {
    id: 'line-1',
    settlementId: 's-1',
    companyId: 'c-1',
    lineType: 'oms_order',
    sourceType: 'oms_order',
    sourceId: 'order-1',
    codRecordId: 'cod-1',
    description: 'Order OMS-1',
    codAmount: D('10.00'),
    fulfillmentFee: D('1.00'),
    shippingFee: D('3.00'),
    codFee: D('1.00'),
    subscriptionFee: D('0.00'),
    adjustment: D('0.00'),
    carrierCost: D('2.00'),
    net: D('5.00'),
    shippingFeeEdited: false,
    amountOverrides: null,
    ruleSnapshot: { feeSnapshot: { codFeePercent: '10' } },
    removedAt: null,
    ...over,
  };
}

function fake(status: string, line: Row, cod: Row | null = null) {
  const calls = {
    lineUpdates: [] as Row[],
    settlementUpdates: [] as Row[],
    codAdjustments: [] as Row[],
    orderUpdates: [] as Row[],
    orderEvents: [] as Row[],
    events: [] as Row[],
    audits: [] as unknown[][],
  };
  const lines = [line];
  const tx = {
    $executeRaw: jest.fn(async (sql: Prisma.Sql) => {
      if (sql.sql.includes('audit_logs')) calls.audits.push(sql.values);
      return 1;
    }),
    $queryRaw: jest.fn(async () => [{ id: 's-1', companyId: 'c-1', number: 'STL-2026-00001', status }]),
    settlementLine: {
      findFirst: jest.fn(async () => (line.removedAt ? null : line)),
      findMany: jest.fn(async () => lines),
      update: jest.fn(async ({ data }: { data: Row }) => {
        calls.lineUpdates.push(data);
        Object.assign(line, data);
        return line;
      }),
    },
    settlement: { update: jest.fn(async ({ data }: { data: Row }) => calls.settlementUpdates.push(data)) },
    codRecord: { findUnique: jest.fn(async () => cod) },
    codAdjustment: { create: jest.fn(async ({ data }: { data: Row }) => calls.codAdjustments.push(data)) },
    omsOrder: {
      findFirst: jest.fn(async () => ({ id: 'order-1', shippingFee: D('3.00'), codAmount: D('10.00') })),
      update: jest.fn(async ({ data }: { data: Row }) => calls.orderUpdates.push(data)),
    },
    omsOrderEvent: { create: jest.fn(async ({ data }: { data: Row }) => calls.orderEvents.push(data)) },
    settlementEvent: { create: jest.fn(async ({ data }: { data: Row }) => calls.events.push(data)) },
  };
  const prisma = { $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) };
  const access = { validateResourceOwnership: jest.fn() };
  const svc = new SettlementsService(prisma as never, access as never);
  jest.spyOn(svc as unknown as { detail: () => Promise<unknown> }, 'detail').mockResolvedValue({ ok: true });
  return { svc, calls, line };
}

const user = { id: 'u-1', role: 'super_admin', email: 'a@emdad.example', companyId: null, tenantScope: 'all', authorizedCompanyIds: [] } as never;
const auditActions = (audits: unknown[][]) => audits.map((v) => v[5]);

describe('D-143 editAmounts', () => {
  it('D-143 the reason is required (at least 3 characters)', async () => {
    const { svc, calls } = fake('draft', omsLine());
    await expect(svc.editAmounts(user, 's-1', 'line-1', { fulfillmentFee: '2', reason: ' x ' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.editAmounts(user, 's-1', 'line-1', { fulfillmentFee: '2', reason: '' })).rejects.toThrow(/reason/);
    expect(calls.lineUpdates).toHaveLength(0);
  });

  it('D-143 a Settled or cancelled settlement is refused', async () => {
    for (const status of ['settled', 'cancelled']) {
      const { svc, calls } = fake(status, omsLine());
      await expect(svc.editAmounts(user, 's-1', 'line-1', { fulfillmentFee: '2', reason: 'agreed' })).rejects.toBeInstanceOf(InvalidStateException);
      expect(calls.lineUpdates).toHaveLength(0);
    }
  });

  it('D-143 a client user or a read-only role cannot edit', async () => {
    const { svc } = fake('draft', omsLine());
    for (const role of ['viewer', 'client_admin']) {
      await expect(
        svc.editAmounts({ ...(user as object), role } as never, 's-1', 'line-1', { fulfillmentFee: '2', reason: 'agreed' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    }
  });

  it('D-143 fee overrides: the line, its net, the totals, the event and the audit (Draft and Issued)', async () => {
    for (const status of ['draft', 'issued']) {
      const { svc, calls, line } = fake(status, omsLine());
      await svc.editAmounts(user, 's-1', 'line-1', { fulfillmentFee: '2.00', codFee: '0.50', carrierCost: '2.75', reason: 'agreed with client' });
      expect(line.fulfillmentFee).toEqual(D('2.00'));
      expect(line.codFee).toEqual(D('0.50'));
      expect(line.carrierCost).toEqual(D('2.75'));
      expect((line.net as Prisma.Decimal).toFixed(2)).toBe('4.50');
      expect(line.amountOverrides).toEqual({ fulfillmentFee: '2.00', codFee: '0.50', carrierCost: '2.75' });
      // Totals recomputed from the saved line.
      expect((calls.settlementUpdates.at(-1)!.net as Prisma.Decimal).toFixed(2)).toBe('4.50');
      expect((calls.settlementUpdates.at(-1)!.chargesTotal as Prisma.Decimal).toFixed(2)).toBe('5.50');
      expect(calls.events).toHaveLength(1);
      expect(calls.events[0]).toMatchObject({ action: SETTLEMENT_ACTIONS.AMOUNTS_EDITED, reason: 'agreed with client', lineId: 'line-1' });
      expect((calls.events[0].details as { changed: string[] }).changed).toEqual(['codFee', 'fulfillmentFee', 'carrierCost']);
      expect(auditActions(calls.audits)).toEqual(['finance.settlement.line_amounts_edited']);
      expect(calls.codAdjustments).toHaveLength(0);
      expect(calls.orderUpdates).toHaveLength(0);
    }
  });

  it('D-143 a COD edit records an audited COD correction of the difference and updates the order (also on Issued, Q-04 bypass)', async () => {
    const cod = { id: 'cod-1', status: 'available', companyId: 'c-1', omsOrderId: 'order-1', originalAmount: D('12.00'), adjustments: [{ amount: D('-2.00') }] };
    const { svc, calls, line } = fake('issued', omsLine(), cod);
    await svc.editAmounts(user, 's-1', 'line-1', { codAmount: '7.50', reason: 'buyer paid less' });
    expect(calls.codAdjustments).toEqual([expect.objectContaining({ codRecordId: 'cod-1', amount: D('-2.50'), reason: 'buyer paid less', createdBy: 'u-1' })]);
    expect(calls.orderUpdates).toEqual([{ codAmount: D('7.50'), codAmountManual: true }]);
    expect(calls.orderEvents[0]).toMatchObject({ omsOrderId: 'order-1', eventType: 'cod.adjustment_created' });
    expect(auditActions(calls.audits)).toEqual(['finance.cod.adjusted', 'finance.settlement.line_amounts_edited']);
    expect(line.codAmount).toEqual(D('7.50'));
    expect((line.codFee as Prisma.Decimal).toFixed(2)).toBe('0.75');
    expect((line.net as Prisma.Decimal).toFixed(2)).toBe('2.75');
  });

  it('D-143 a COD may be set to 0 (D-142)', async () => {
    const cod = { id: 'cod-1', status: 'available', companyId: 'c-1', omsOrderId: 'order-1', originalAmount: D('10.00'), adjustments: [] };
    const { svc, calls, line } = fake('draft', omsLine(), cod);
    await svc.editAmounts(user, 's-1', 'line-1', { codAmount: '0', reason: 'broken product' });
    expect(calls.codAdjustments[0].amount).toEqual(D('-10.00'));
    expect(calls.orderUpdates[0]).toEqual({ codAmount: D('0.00'), codAmountManual: true });
    expect((line.net as Prisma.Decimal).toFixed(2)).toBe('-4.00');
  });

  it('D-143 a COD that is no longer Available is refused', async () => {
    const cod = { id: 'cod-1', status: 'pending', companyId: 'c-1', omsOrderId: 'order-1', originalAmount: D('10.00'), adjustments: [] };
    const { svc, calls } = fake('draft', omsLine(), cod);
    await expect(svc.editAmounts(user, 's-1', 'line-1', { codAmount: '8', reason: 'buyer paid less' })).rejects.toBeInstanceOf(InvalidStateException);
    expect(calls.codAdjustments).toHaveLength(0);
  });

  it('D-143 a shipping fee edit updates the order like FIN-0214', async () => {
    const { svc, calls, line } = fake('draft', omsLine());
    await svc.editAmounts(user, 's-1', 'line-1', { shippingFee: '4.25', reason: 'remote area' });
    expect(line.shippingFeeEdited).toBe(true);
    expect(calls.orderUpdates[0]).toMatchObject({
      shippingFee: D('4.25'),
      clientShippingRateBreakdown: { manualOverride: true, source: 'settlement', settlementId: 's-1', previousFee: '3', newFee: '4.25' },
    });
    expect(auditActions(calls.audits)).toEqual(['finance.shipping_fee.adjusted', 'finance.settlement.line_amounts_edited']);
  });

  it('D-143 a carrier-cost-only edit is recorded as an internal event (the client never sees it)', async () => {
    const { svc, calls } = fake('issued', omsLine());
    await svc.editAmounts(user, 's-1', 'line-1', { carrierCost: '1.00', reason: 'carrier invoice' });
    expect(calls.events[0].action).toBe(SETTLEMENT_ACTIONS.CARRIER_COST_EDITED);
  });

  it('D-143 a subscription line edits its subscription fee; a custom line its adjustment', async () => {
    const sub = fake('draft', omsLine({ lineType: 'subscription_cycle', sourceType: 'billing_cycle', codRecordId: null, codAmount: D(0), fulfillmentFee: D(0), shippingFee: D(0), codFee: D(0), carrierCost: null, subscriptionFee: D('10') }));
    await sub.svc.editAmounts(user, 's-1', 'line-1', { subscriptionFee: '8', reason: 'promo month' });
    expect((sub.line.net as Prisma.Decimal).toFixed(2)).toBe('-8.00');
    expect(sub.line.amountOverrides).toEqual({ subscriptionFee: '8.00' });

    const custom = fake('draft', omsLine({ lineType: 'custom', sourceType: null, sourceId: null, codRecordId: null, codAmount: D(0), fulfillmentFee: D(0), shippingFee: D(0), codFee: D(0), carrierCost: null, adjustment: D('5') }));
    await expect(custom.svc.editAmounts(user, 's-1', 'line-1', { adjustment: '0', reason: 'typo fix' })).rejects.toThrow(/cannot be 0/);
    await custom.svc.editAmounts(user, 's-1', 'line-1', { adjustment: '-3', reason: 'typo fix' });
    expect((custom.line.net as Prisma.Decimal).toFixed(2)).toBe('-3.00');
  });
});

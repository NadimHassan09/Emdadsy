import { Prisma } from '@prisma/client';

import { countByStatus, deliveryRates, omsSummary, profitSummary, unpaidByCurrency } from './business-dashboard';
import { BusinessDashboardService } from './business-dashboard.service';

const d = (v: string) => new Prisma.Decimal(v);

describe('owner dashboard calculations', () => {
  it('counts statuses as text, including values Prisma does not know', () => {
    expect(countByStatus([{ status: 'draft', n: 2n }, { status: 'waiting_for_confirmation', n: 1n }])).toEqual({
      total: 3,
      byStatus: { draft: 2, waiting_for_confirmation: 1 },
    });
  });

  it('buckets OMS statuses like the list and rates delivery per client', () => {
    const r = omsSummary([
      { company_id: 'a', name: 'A', status: 'delivered', n: 2n },
      { company_id: 'a', name: 'A', status: 'completed', n: 1n },
      { company_id: 'a', name: 'A', status: 'returned', n: 1n },
      { company_id: 'b', name: 'B', status: 'picking', n: 1n },
    ]);
    expect(r.orders.byStatus).toEqual({ delivered: 3, returned: 1, processing: 1 });
    expect(r.delivery).toEqual({ delivered: 3, returned: 1, successRate: 75, returnRate: 25 });
    expect(r.clients.map((c) => [c.companyId, c.successRate])).toEqual([['a', 75], ['b', null]]);
    expect(deliveryRates(0, 0).returnRate).toBeNull();
  });

  it('profit is the four client fees minus the carrier cost', () => {
    const p = profitSummary({
      subscription: d('100'), fulfillment: d('20.50'), shipping: d('30'), cod_fee: d('4.50'),
      carrier_cost: d('25'), missing_cost: 2n,
    });
    expect([p.fees, p.profit, p.linesMissingCarrierCost]).toEqual(['155.00', '130.00', 2]);
    expect(profitSummary(undefined).profit).toBe('0.00');
  });

  it('never adds currencies together', () => {
    const r = unpaidByCurrency([
      { shippingCost: '5', currency: 'SYP' },
      { shippingCost: '3', currency: 'USD' },
      { shippingCost: '9', currency: 'SYP', manualCostAmount: '2', manualCostCurrency: 'USD' },
      {},
    ]);
    expect(r).toEqual({
      totals: [
        { currency: 'USD', amount: '5.00', count: 2 },
        { currency: 'SYP_NEW', amount: '5.00', count: 1 },
      ],
      withoutCost: 1,
    });
    // owner 2026-12-12: a carrier fee with no stated currency is never counted as dollars
    expect(unpaidByCurrency([{ shippingCost: '3', currency: null }])).toEqual({ totals: [], withoutCost: 1 });
  });
});

describe('owner dashboard money access', () => {
  const run = async (role: string) => {
    const tx = { $executeRaw: jest.fn(), $queryRaw: jest.fn().mockResolvedValue([]), carrierShipment: { findMany: jest.fn().mockResolvedValue([]) } };
    const prisma = {
      $transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
      shippingFxSettings: { findFirst: jest.fn().mockResolvedValue(null), findUnique: jest.fn().mockResolvedValue(null) },
    };
    const settlements = {
      dashboard: jest.fn().mockResolvedValue({
        emdadOwesClients: {}, clientsOweEmdad: {}, pendingCod: {}, availableUnsettledCod: {}, codOnOpenSettlements: {}, drafts: 0,
      }),
    };
    const svc = new BusinessDashboardService(prisma as never, {} as never, settlements as never);
    const result = await svc.business({ role, tenantScope: 'all' } as never, {});
    return { result, tx, settlements };
  };
  const previous = process.env.FINANCE_SETTLEMENTS_ENABLED;
  afterEach(() => {
    if (previous === undefined) delete process.env.FINANCE_SETTLEMENTS_ENABLED;
    else process.env.FINANCE_SETTLEMENTS_ENABLED = previous;
  });

  it('gives a user without finance read no money at all', async () => {
    const { result, tx, settlements } = await run('wh_operator');
    expect(result).not.toHaveProperty('money');
    expect(tx.carrierShipment.findMany).not.toHaveBeenCalled();
    expect(settlements.dashboard).not.toHaveBeenCalled();
  });

  it('says settlements are off instead of failing', async () => {
    process.env.FINANCE_SETTLEMENTS_ENABLED = 'false';
    const { result, settlements } = await run('super_admin');
    expect(result.money).toMatchObject({ settlementsEnabled: false, exchangeRate: null });
    expect(settlements.dashboard).not.toHaveBeenCalled();
  });
});

import {
  OMS_ORDER_DELETE_ROLES,
  canRoleDeleteOmsOrder,
  omsOrderDeleteBlockers,
  stockFullyRestored,
  type OmsOrderDeleteFacts,
} from './oms-order-delete.policy';

const clean: OmsOrderDeleteFacts = {
  status: 'cancelled',
  billingLineCount: 0,
  codStatus: null,
  codCredited: false,
  returnCount: 0,
  liveShipmentAwbs: [],
  stockMovements: [],
};

const take = { productId: 'p1', lotId: 'l1', fromLocationId: 'bin-a', toLocationId: null, quantity: '3' };
const putBack = { productId: 'p1', lotId: 'l1', fromLocationId: null, toLocationId: 'bin-a', quantity: '3.0000' };

describe('M14 permanent deletion rules', () => {
  it('FIN-0191 only super_admin and wh_manager may delete', () => {
    expect([...OMS_ORDER_DELETE_ROLES].sort()).toEqual(['super_admin', 'wh_manager']);
    for (const role of ['finance', 'wh_operator', 'inventory_controller', 'viewer', 'client', '', null, undefined]) {
      expect(canRoleDeleteOmsOrder(role as string)).toBe(false);
    }
    expect(canRoleDeleteOmsOrder('super_admin')).toBe(true);
    expect(canRoleDeleteOmsOrder('wh_manager')).toBe(true);
  });

  it('FIN-0189 a clean cancelled order has no blocker', () => {
    expect(omsOrderDeleteBlockers(clean)).toEqual([]);
  });

  it('FIN-0189 each blocking condition is named on its own', () => {
    const cases: Array<[Partial<OmsOrderDeleteFacts>, string, RegExp]> = [
      [{ status: 'waiting_for_confirmation' }, 'not_cancelled', /Only cancelled orders.*waiting_for_confirmation/],
      [{ billingLineCount: 1 }, 'on_invoice_or_settlement', /invoice or settlement/],
      [{ codStatus: 'paid_out' }, 'cod_paid_or_settled', /COD was paid out/],
      [{ codStatus: 'settled' }, 'cod_paid_or_settled', /COD/],
      [{ codStatus: 'pending', codCredited: true }, 'cod_paid_or_settled', /credited/],
      [{ returnCount: 2 }, 'has_return', /return/],
      [{ liveShipmentAwbs: ['AWB-77'] }, 'live_carrier_shipment', /AWB-77/],
      [{ stockMovements: [take] }, 'stock_not_restored', /Stock was taken/],
    ];
    for (const [patch, code, message] of cases) {
      const blockers = omsOrderDeleteBlockers({ ...clean, ...patch });
      expect(blockers.map((b) => b.code)).toEqual([code]);
      expect(blockers[0].message).toMatch(message);
    }
  });

  it('FIN-0189 a pending or invalidated COD alone does not block (it is removed with the order)', () => {
    expect(omsOrderDeleteBlockers({ ...clean, codStatus: 'pending' })).toEqual([]);
    expect(omsOrderDeleteBlockers({ ...clean, codStatus: 'invalidated' })).toEqual([]);
  });

  it('FIN-0189 Q-31: stock exactly put back counts as restored; partial or elsewhere does not', () => {
    expect(stockFullyRestored([])).toBe(true);
    expect(stockFullyRestored([take, putBack])).toBe(true);
    expect(stockFullyRestored([take])).toBe(false);
    expect(stockFullyRestored([take, { ...putBack, quantity: '2' }])).toBe(false);
    expect(stockFullyRestored([take, { ...putBack, toLocationId: 'bin-b' }])).toBe(false);
    expect(stockFullyRestored([take, { ...putBack, lotId: 'l2' }])).toBe(false);
    // Moving inside the warehouse and then shipping is still stock taken.
    expect(
      stockFullyRestored([
        { ...take, toLocationId: 'staging' },
        { ...take, fromLocationId: 'staging' },
      ]),
    ).toBe(false);
    expect(omsOrderDeleteBlockers({ ...clean, stockMovements: [take, putBack] })).toEqual([]);
  });
});

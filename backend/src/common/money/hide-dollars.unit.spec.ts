/** D-182 (B12): on a SYP order only a super admin reads dollars. The rule on objects, and the answer filter that applies it. */
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';

import { lastValueFrom, of } from 'rxjs';

import { MoneyFieldsInterceptor } from '../interceptors/money-fields.interceptor';
import { hideDollars } from './hide-dollars';

const A = '11111111-1111-4111-8111-111111111111';
const lira = (over: object = {}) => ({
  id: A, orderNumber: 'X', currency: 'SYP_NEW', codAmount: '3000', shippingFee: '2.5', feeEstimateRate: '120',
  carrierCost: { usd: '1.5', originalAmount: '1.5' }, shippingMargin: { margin: '1' }, linkedOutboundOrder: { shippingQuotedPrice: '1.5', status: 'shipped' }, ...over,
});

describe('hideDollars', () => {
  it('a SYP order at any depth: no dollar amount, the lira and the rest stay, and it says that a price is hidden', () => {
    expect(hideDollars({ total: 1, items: [{ order: lira() }] })).toEqual({
      total: 1,
      items: [{ order: { id: A, orderNumber: 'X', currency: 'SYP_NEW', codAmount: '3000', shippingFee: null, feeEstimateRate: null, carrierCost: null, shippingMargin: null, linkedOutboundOrder: { shippingQuotedPrice: null, status: 'shipped' }, shippingFeeHidden: true } }],
    });
  });

  it('a dollar order next to it is untouched, also when its carrier charged in SYP', () => {
    const usd = lira({ currency: 'USD', carrierShipments: [{ currency: 'SYP_NEW', shippingCost: '500', costUsd: '3.5' }], recentCostChanges: [{ currency: 'SYP_NEW', amount: '500', amountUsd: '3.5' }] });
    expect(hideDollars([usd, lira()])[0]).toEqual(usd);
  });

  it('D-183: a new carrier cost in the history and in the audit log; the amount of a COD stays', () => {
    const event = { orderId: A, originalAmount: '490', originalCurrency: 'SYP_NEW', newCarrierCostUsd: '3.5', fxRate: '140', reason: 'it was 490' };
    expect(hideDollars(event, true)).toEqual({ ...event, originalAmount: null, newCarrierCostUsd: null, fxRate: null, reason: null });
    const audit = { shipmentId: A, carrierAmount: '280', manualAmount: '490', usd: '3.5', fxRate: null };
    expect(hideDollars(audit, true)).toEqual({ shipmentId: A, carrierAmount: null, manualAmount: null, usd: null, fxRate: null });
    expect(hideDollars({ codFee: '30', originalAmount: '3000' }, true)).toEqual({ codFee: '30', originalAmount: '3000' });
    expect(hideDollars(event, false)).toEqual(event);
  });

  it('a list of costs becomes empty, so a page that goes through it still works', () => {
    const row = { orderCurrency: 'SYP_NEW', currency: 'USD', shippingCost: '3', recentCostChanges: [{ amount: '3' }], providerCode: 'X' };
    expect(hideDollars(row)).toEqual({ orderCurrency: 'SYP_NEW', currency: 'USD', shippingCost: null, recentCostChanges: [], providerCode: 'X', shippingCostHidden: true });
  });

  it('a settlement: the lira fees of a SYP part and its lines stay, the carrier cost and the dollar prices go, the dollar part stays', () => {
    const line = { codAmount: '3000', codFee: '30', shippingFee: '350', fulfillmentFee: '140', subscriptionFee: '0', net: '2480', carrierCost: '1.5', margin: null };
    const s = {
      rate: { newSypPerUsd: '140' },
      lines: [{ ...line, currency: 'SYP_NEW', feesUsd: { shipping: '2.5' }, ruleSnapshot: { feeSnapshot: { fulfillmentFee: '1', rule: { basePrice: '1', baseUnits: 5 } } } }, { ...line, currency: 'USD' }],
      parts: [{ currency: 'SYP_NEW', net: '2480', feesUsd: { codFee: '0.21' }, statement: { tables: [{ rows: [line] }] } }],
    };
    expect(hideDollars(s)).toEqual({
      rate: { newSypPerUsd: '140' },
      lines: [{ ...line, currency: 'SYP_NEW', carrierCost: null, feesUsd: null, ruleSnapshot: { feeSnapshot: { fulfillmentFee: null, rule: { basePrice: null, baseUnits: 5 } } } }, { ...line, currency: 'USD' }],
      parts: [{ currency: 'SYP_NEW', net: '2480', feesUsd: null, statement: { tables: [{ rows: [{ ...line, carrierCost: null }] }] } }],
    });
  });

  it('a changed fee in the history or in the audit log: no number, and not the words typed with it', () => {
    const events = [
      { orderCurrency: 'SYP_NEW', eventType: 'shipping_fee.adjusted', payload: { previousShippingFee: '2.5', newShippingFee: '4', difference: '1.5', reason: 'was $2.50', mode: 'single' } },
      { orderCurrency: 'SYP_NEW', newState: { shippingFee: '2.5', reason: 'was $2.50' } },
      { orderCurrency: 'SYP_NEW', eventType: 'order.cancelled', payload: { reason: 'client asked' } },
      { orderCurrency: 'SYP_NEW', payload: { changes: { shippingFee: { from: '2.5', to: '4' }, codAmount: { from: '1', to: '2' } } } },
    ];
    const [fee, audit, other, edit] = hideDollars(events) as any[];
    expect(fee.payload).toEqual({ previousShippingFee: null, newShippingFee: null, difference: null, reason: null, mode: 'single' });
    expect(audit.newState).toMatchObject({ shippingFee: null, reason: null });
    expect(other).toEqual(events[2]);
    expect(edit.payload.changes).toMatchObject({ shippingFee: null, codAmount: { from: '1', to: '2' } });
  });
});

function filter(role: string, body: unknown, { url = '/api/oms/orders', switchedTo = 'SYP_NEW' } = {}) {
  const $queryRaw = jest.fn().mockResolvedValue([{ id: A, status: 'processing', fee: '2.5', rate: '120', charged: null }]);
  const moneySettings = { findUnique: jest.fn().mockResolvedValue({ orderCurrency: switchedTo }) };
  const context = { getType: () => 'http', switchToHttp: () => ({ getRequest: () => ({ user: { role }, originalUrl: url }) }) };
  const icpt = new MoneyFieldsInterceptor({ $queryRaw, moneySettings } as never);
  return { $queryRaw, answer: async () => (await lastValueFrom(icpt.intercept(context as never, { handle: () => of(body) }))) as any };
}

describe('the answer filter for staff', () => {
  it('a super admin reads the dollars, and beside them the lira the shop sees', async () => {
    expect(await filter('super_admin', lira()).answer()).toEqual({ ...lira(), shippingFeeLira: '300', shippingFeeState: 'estimate' });
  });

  it.each(['wh_manager', 'wh_operator', 'finance', 'viewer'])('%s reads the same lira, and no dollar', async (role) => {
    const f = filter(role, { items: [lira(), lira({ currency: 'USD' })] });
    const { items } = await f.answer();
    expect(items[0]).toMatchObject({ shippingFee: null, shippingFeeLira: '300', shippingFeeState: 'estimate', shippingFeeHidden: true });
    expect(JSON.stringify(items[0])).not.toMatch(/2\.5|120|1\.5/);
    expect(items[1]).toEqual(lira({ currency: 'USD' }));
    expect(f.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it.each(['oms_readonly', 'wms_readonly', 'inventory_controller'])('%s: no money at all, as before', async (role) => {
    const text = JSON.stringify(await filter(role, lira()).answer());
    expect(text).not.toMatch(/shippingFee|2\.5|300"/);
  });

  it('dollars alone: the same answer, and no query', async () => {
    const body = { items: [lira({ currency: 'USD' })] };
    const f = filter('wh_manager', body);
    expect(await f.answer()).toBe(body);
    expect(f.$queryRaw).not.toHaveBeenCalled();
  });

  it('a file the controller already sent is not read', async () => {
    const sent = new ServerResponse(new IncomingMessage(new Socket()));
    Object.assign(sent, { itself: sent });
    for (const body of [sent, { success: true, data: sent }]) expect(await filter('wh_manager', body).answer()).toBe(body);
  });

  const plan = { cycleLengthDays: 30, fixedSubscriptionFee: '40', codFeePercent: '1', rules: { oms: { basePrice: '1', baseUnits: 5 } } };
  it('subscription plans while new orders are in SYP: the plan without its prices, but not for a super admin', async () => {
    const at = { url: '/api/billing/plans/1' };
    expect(await filter('wh_manager', plan, at).answer()).toEqual({ ...plan, fixedSubscriptionFee: null, rules: { oms: { basePrice: null, baseUnits: 5 } } });
    expect(await filter('super_admin', plan, at).answer()).toEqual(plan);
    expect(await filter('wh_manager', plan, { ...at, switchedTo: 'USD' }).answer()).toEqual(plan);
  });
});

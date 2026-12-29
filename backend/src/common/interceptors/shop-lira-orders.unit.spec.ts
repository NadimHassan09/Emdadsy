/** D-181 (B11): the answer filter of the shops. A lira order never leaves with its dollar fee, whatever service made the answer. */
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';

import { Prisma } from '@prisma/client';
import { lastValueFrom, of } from 'rxjs';

import { clientTimelineEvents, scrubInternalKeys } from '../../modules/client-portal/shared/client-payload-scrub';
import { publicOmsOrder, publicOmsOrderListItem } from '../../modules/client-portal/external-api/public-order.serialize';
import { MoneyFieldsInterceptor } from './money-fields.interceptor';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const row = (id: string, over: object = {}) => ({ id, companyId: 'c', orderNumber: 'X', currency: 'SYP_NEW', shippingFee: new Prisma.Decimal('2.5'), codAmount: '3000', ...over });

function filter(role: string, body: unknown) {
  // What the one query answers: A is charged with 350, B is not known.
  const $queryRaw = jest.fn().mockResolvedValue([{ id: A, status: 'delivered', fee: '2.5', rate: '120', charged: '350' }]);
  const context = { getType: () => 'http', switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }) };
  const icpt = new MoneyFieldsInterceptor({ $queryRaw } as never);
  return { $queryRaw, answer: async () => (await lastValueFrom(icpt.intercept(context as never, { handle: () => of(body) }))) as any };
}

describe('the answer filter for a shop', () => {
  it.each(['client_admin', 'client_staff'])('%s: the SYP fee and its state at any depth, one query for all; an order nobody knows gets nothing', async (role) => {
    const f = filter(role, { items: [row(A), { order: row(B) }], total: 2 });
    const { items } = await f.answer();
    expect([items[0].shippingFee, items[0].shippingFeeState]).toEqual(['350', 'final']);
    expect([items[1].order.shippingFee, items[1].order.shippingFeeState]).toEqual([null, null]);
    expect(f.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('dollars alone: the same answer, and no query', async () => {
    const body = { items: [row(A, { currency: 'USD' })] };
    const f = filter('client_admin', body);
    expect(await f.answer()).toBe(body);
    expect(f.$queryRaw).not.toHaveBeenCalled();
  });

  it('an old row with the code SYP: its dollar fee is not shown as SYP', async () => {
    const f = filter('client_admin', row(A, { currency: 'SYP' }));
    expect(await f.answer()).toMatchObject({ shippingFee: null, shippingFeeState: null });
  });

  it('an answer that already says its state (the API) and a settlement part in SYP stay as they are', async () => {
    const body = [{ currency: 'SYP', shippingFee: '300', shippingFeeState: 'estimate' }, { currency: 'SYP', shippingFee: '350', net: '2480' }];
    expect(await filter('client_admin', body).answer()).toEqual(body);
  });

  it('a file the controller already sent is not read', async () => {
    const sent = new ServerResponse(new IncomingMessage(new Socket()));
    Object.assign(sent, { itself: sent });
    for (const body of [sent, { success: true, data: sent }]) expect(await filter('client_admin', body).answer()).toBe(body);
  });

  it('staff: a dollar order is untouched (D-182 has the rule for SYP orders)', async () => {
    const body = row(A, { currency: 'USD' });
    const f = filter('super_admin', body);
    expect(await f.answer()).toBe(body);
    expect(f.$queryRaw).not.toHaveBeenCalled();
  });

  it('without a database nothing is guessed', async () => {
    const context = { getType: () => 'http', switchToHttp: () => ({ getRequest: () => ({ user: { role: 'client_admin' } }) }) };
    const out = await lastValueFrom(new MoneyFieldsInterceptor().intercept(context as never, { handle: () => of(row(A)) }));
    expect(out).toMatchObject({ shippingFee: null, shippingFeeState: null });
  });
});

describe('the history of an order', () => {
  it('says that the fee was changed, without a number and without the words of staff', () => {
    const events = [
      { eventType: 'shipping_fee.adjusted', createdAt: 't', payload: { orderNumber: 'X', previousShippingFee: '2.5', newShippingFee: '4', difference: '1.5', reason: 'was $2.50', mode: 'single' } },
      { eventType: 'oms.destination_changed', payload: { newDestination: { governorate: 'حمص' }, previousShippingFee: '2.5', newShippingFee: '4', shippingFeeDelta: '1.5' } },
      { eventType: 'order.updated', payload: { fields: ['shippingFee'], changes: { shippingFee: { from: '2.5', to: '4' }, codAmount: { from: '3000', to: '2500' } }, nextSettlementAmount: '-1.50', note: 'call first' } },
    ];
    expect(clientTimelineEvents(events)).toEqual([
      { eventType: 'shipping_fee.adjusted', createdAt: 't', payload: { orderNumber: 'X', mode: 'single' } },
      { eventType: 'oms.destination_changed', payload: { newDestination: { governorate: 'حمص' } } },
      { eventType: 'order.updated', payload: { fields: ['shippingFee'], changes: { codAmount: { from: '3000', to: '2500' } }, note: 'call first' } },
    ]);
  });

  it('what a carrier was told about the money never reaches a shop', () => {
    expect(scrubInternalKeys({ codAmount: '3000', codFxRate: '12000', codCollectionAmount: '25', codCollectionCurrency: 'USD', clientShippingRateBreakdown: { base: 2.5 } })).toEqual({ codAmount: '3000' });
  });
});

describe('the API answer', () => {
  it('gives the state of a SYP order, and leaves a dollar order as it was', () => {
    const lira = row(A, { shippingFee: '300', shippingFeeState: 'estimate' }) as never;
    expect(publicOmsOrder(lira)).toMatchObject({ shippingFee: '300', shippingFeeState: 'estimate' });
    expect(publicOmsOrderListItem(lira)).toMatchObject({ shippingFee: '300', shippingFeeState: 'estimate' });
    const dollar = row(A, { currency: 'USD' }) as never;
    expect(publicOmsOrder(dollar)).not.toHaveProperty('shippingFeeState');
    expect(publicOmsOrderListItem(dollar)).not.toHaveProperty('shippingFee');
  });
});

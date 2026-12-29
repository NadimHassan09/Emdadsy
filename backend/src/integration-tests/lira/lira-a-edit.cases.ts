/** D-163 (task A5): an edit never changes an order's currency, and only a super admin touches a dollar price of a lira order. */
import assert from 'node:assert/strict';

import { estimatedFee } from '../../common/money/order-currency';
import { OutboundService } from '../../modules/outbound/outbound.service';
import { liraWorld, type LiraWorld } from './lira-app';
import { at, refusalOf } from './lira-a-create.cases';
import { setOrderCurrency, setRate, type LiraCase } from './lira-harness';

type Form = Record<string, unknown>;
const edit = (w: LiraWorld, id: string, dto: Form, who = w.admin) => w.orders.update(id, who, dto as never);
const line = (w: LiraWorld, unitPrice: number | null, requestedQuantity = 2) => ({ lines: [{ productId: w.product.id, requestedQuantity, unitPrice }] });
const facts = async (w: LiraWorld, id: string) => {
  const o = await w.read(id);
  return [o.currency, o.codAmount === null ? null : Number(o.codAmount), Number(o.shippingFee), o.feeEstimateRate === null ? null : Number(o.feeEstimateRate)];
};
const lira = (fn: (w: LiraWorld, id: string) => Promise<void>, over: Form | ((w: LiraWorld) => Form) = {}): LiraCase['run'] =>
  at('SYP_NEW', 120, async (w) => fn(w, (await w.create({ currency: 'SYP', ...(typeof over === 'function' ? over(w) : over) })).id));

export const liraEditCases: LiraCase[] = [
  {
    name: 'A5 1, 2: a lira COD from 3,000 to 2,500; 2500.5 is refused at its field',
    run: lira(async (w, id) => {
      await edit(w, id, { codAmount: 2500 });
      assert.deepEqual(await facts(w, id), ['SYP_NEW', 2500, 2.5, 120]);
      const refused = await refusalOf(edit(w, id, { codAmount: 2500.5 }));
      assert.deepEqual([refused.code, Object.keys(refused.fields ?? {})], ['WHOLE_LIRA', ['codAmount']]);
      assert.equal((await refusalOf(edit(w, id, line(w, 1500.5)))).code, 'WHOLE_LIRA');
      assert.deepEqual(await facts(w, id), ['SYP_NEW', 2500, 2.5, 120]);
    }),
  },
  {
    name: 'A5 3: another currency in an edit is refused and nothing changes; the same one is ignored',
    run: lira(async (w, id) => {
      for (const currency of ['USD', 'SYP_OLD', 'EUR']) {
        assert.equal((await refusalOf(edit(w, id, { currency, notes: 'x' }))).code, 'ORDER_CURRENCY_FIXED', currency);
      }
      assert.equal((await w.read(id)).notes, null);
      for (const currency of ['SYP', 'SYP_NEW', undefined]) await edit(w, id, { currency, notes: String(currency) });
      assert.deepEqual(await facts(w, id), ['SYP_NEW', 3000, 2.5, 120]);
    }),
  },
  {
    name: 'A5 3: the shipping details of the warehouse order cannot change the currency either',
    run: lira(async (w, id) => {
      await w.approve(id);
      const outbound = w.app.get(OutboundService);
      const outboundId = (await w.read(id)).outboundOrderId!;
      for (const status of ['waiting_for_shipping_method', 'waiting_for_shipping_details'] as const) {
        await w.prisma.outboundOrder.update({ where: { id: outboundId }, data: { status } });
        const save = (over: Form) => outbound.saveShippingDetails(w.admin, outboundId, { shippingMethod: 'manual', ...over } as never);
        assert.equal((await refusalOf(save({ currency: 'USD' }))).code, 'ORDER_CURRENCY_FIXED', status);
        assert.equal((await refusalOf(save({ codAmount: 10.5 }))).code, 'WHOLE_LIRA', status);
        await save({ currency: 'SYP' });
        const o = await w.read(id);
        assert.deepEqual([o.currency, o.outboundOrder!.currency, Number(o.outboundOrder!.codAmount)], ['SYP_NEW', 'SYP_NEW', 3000]);
      }
    }),
  },
  {
    name: 'A5 4: an old dollar order edited while the switch is on lira stays in dollars, with its cents',
    run: async (ctx) => {
      const w = await liraWorld(ctx.prisma);
      await setOrderCurrency(ctx.prisma, 'USD');
      const { id } = await w.create({ currency: 'USD', ...line(w, 45) });
      await setOrderCurrency(ctx.prisma, 'SYP_NEW');
      await edit(w, id, { ...line(w, 22.75), currency: 'USD' });
      assert.deepEqual(await facts(w, id), ['USD', 45.5, 2.5, null]);
      await edit(w, id, { shippingFee: 9 }, w.manager);
      assert.deepEqual(await facts(w, id), ['USD', 45.5, 9, null], 'a warehouse manager still changes the fee of a dollar order');
    },
  },
  {
    name: 'A5 5: a super admin changes the price of a lira order in dollars; the estimate keeps the rate of the day it was made',
    run: lira(async (w, id) => {
      await setRate(w.prisma, 140);
      await edit(w, id, { shippingFee: 4 });
      const o = await w.read(id);
      assert.deepEqual(await facts(w, id), ['SYP_NEW', 3000, 4, 120]);
      assert.equal(estimatedFee(o.shippingFee, o.feeEstimateRate)?.toString(), '480');
    }),
  },
  {
    name: 'A5 6, 7: a warehouse manager saves the address and the dollars stay; every way to send a dollar price is 403',
    run: lira(async (w, id) => {
      await edit(w, id, { addressLine2: 'Street 5' }, w.manager);
      assert.deepEqual(await facts(w, id), ['SYP_NEW', 3000, 2.5, 120]);
      assert.equal((await refusalOf(edit(w, id, { shippingFee: 9 }, w.manager))).code, 'DOLLAR_PRICE_FORBIDDEN');
      assert.equal((await refusalOf(edit(w, id, { shippingFee: 0 }, w.manager))).code, 'DOLLAR_PRICE_FORBIDDEN');
      await w.orders.confirm(id, w.admin);
      assert.equal((await refusalOf(w.orders.approve(id, w.manager, { shippingFee: 9 } as never))).code, 'DOLLAR_PRICE_FORBIDDEN');
      const o = await w.read(id);
      assert.deepEqual([Number(o.shippingFee), o.addressLine2, o.outboundOrderId], [2.5, 'Street 5', null]);
    }),
  },
  {
    name: 'A5 8, 9: prepaid lira becomes COD only with an amount; back to prepaid its COD is empty, not 0',
    run: lira(
      async (w, id) => {
        await assert.rejects(() => edit(w, id, { paymentMethod: 'COD' }), /COD amount above 0/);
        await edit(w, id, { paymentMethod: 'COD', ...line(w, 1500) });
        assert.equal((await facts(w, id))[1], 3000);
        await edit(w, id, { paymentMethod: 'PREPAID' });
        assert.deepEqual((await facts(w, id)).slice(0, 2), ['SYP_NEW', null]);
      },
      (w) => ({ paymentMethod: 'PREPAID', lines: [{ productId: w.product.id, requestedQuantity: 2 }] }),
    ),
  },
  {
    name: 'A5 10: two people edit the same lira order: the second is told',
    run: lira(async (w, id) => {
      const { editVersion } = (await w.orders.editContext(id, w.admin)) as unknown as { editVersion: string };
      await edit(w, id, { editVersion, codAmount: 2500 });
      await assert.rejects(() => edit(w, id, { editVersion, codAmount: 2000 }), /Someone else edited this order/);
      assert.equal((await facts(w, id))[1], 2500);
    }),
  },
];

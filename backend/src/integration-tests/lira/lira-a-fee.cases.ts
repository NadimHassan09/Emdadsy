/** D-164 (task A6): a lira order gets its shipping fee from the dollar price list, and only a super admin sees or sets it. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { estimatedFee } from '../../common/money/order-currency';
import { MissingValuesService } from '../../modules/finance/missing-values/missing-values.service';
import { OmsBulkService } from '../../modules/oms/oms-bulk.service';
import { addReshipFeeInTx } from '../../modules/shipping/reship-fee';
import { ShippingFeeService } from '../../modules/shipping/shipping-fee.service';
import { HOMS, type LiraWorld } from './lira-app';
import { at, refusalOf } from './lira-a-create.cases';
import { setOrderCurrency, setRate, type LiraCase } from './lira-harness';

const feeOf = async (w: LiraWorld, id: string) => {
  const o = await w.read(id);
  const estimate = estimatedFee(o.shippingFee, o.feeEstimateRate);
  return [Number(o.shippingFee), Number(o.outboundOrder?.shippingFee ?? o.shippingFee), estimate === null ? null : Number(estimate)];
};
const openMarks = (w: LiraWorld, id: string) => w.prisma.financeMissingValue.findMany({ where: { entityId: id, status: 'open' } });
const press = (w: LiraWorld, id: string, shippingFee: number, who = w.admin) => w.orders.adjustShippingFee(who, id, { shippingFee, reason: 'Agreed with the client' });
const NO_PRICE = { city: 'حلب', district: 'مدينة حلب', addressLine1: 'العزيزية' };

export const liraFeeCases: LiraCase[] = [
  {
    name: 'A6 1: a lira order takes the dollar price of its area, with no "missing fee" mark, and keeps it at approval',
    run: at('SYP_NEW', 120, async (w) => {
      const { id } = await w.create({ currency: 'SYP' });
      assert.deepEqual([await feeOf(w, id), await openMarks(w, id)], [[2.5, 2.5, 300], []]);
      await w.approve(id);
      assert.deepEqual(await feeOf(w, id), [2.5, 2.5, 300]);
    }),
  },
  {
    name: 'A6 2: another area changes the dollars; the estimate follows the price at the rate of the day the order was made',
    run: at('SYP_NEW', 120, async (w) => {
      const { id } = await w.create({ currency: 'SYP' });
      await setRate(w.prisma, 140);
      await w.orders.update(id, w.manager, { ...HOMS } as never);
      assert.deepEqual(await feeOf(w, id), [4, 4, 480]);
    }),
  },
  {
    name: 'A6 3: a failed delivery sent again adds the shipping fee once more, in dollars',
    run: at('SYP_NEW', 120, async (w) => {
      const { id } = await w.create({ currency: 'SYP' });
      await w.approve(id);
      // The fee is fixed when the parcel leaves; then it comes back and is sent again.
      await w.prisma.$transaction(async (tx) => {
        await w.app.get(ShippingFeeService).syncClientRate(tx, id, { lock: true });
        await addReshipFeeInTx(tx, { omsOrderId: id, omsReturnId: randomUUID(), actor: w.admin });
      });
      assert.deepEqual(await feeOf(w, id), [5, 5, 600]);
    }),
  },
  {
    name: 'A6 4: no price for the area: fee 0 with the "needs attention" mark, never a silent 0',
    run: at('SYP_NEW', 120, async (w) => {
      const { id } = await w.create({ currency: 'SYP', ...NO_PRICE });
      const marks = await openMarks(w, id);
      assert.deepEqual([Number((await w.read(id)).shippingFee ?? 0), marks.map((m) => m.field)], [0, ['shipping_fee']]);
    }),
  },
  {
    name: 'A6 5: an old order with the code SYP still gets no guess',
    run: at('USD', 120, async (w) => {
      const { id } = await w.create({ currency: 'USD', lines: [{ productId: w.product.id, requestedQuantity: 1, unitPrice: 45 }] });
      await w.prisma.omsOrder.update({ where: { id }, data: { currency: 'SYP' } });
      await w.orders.update(id, w.admin, { ...HOMS } as never);
      assert.deepEqual((await openMarks(w, id)).map((m) => m.reason), ['currency_mismatch']);
    }),
  },
  {
    name: 'A6 9: the fee button on a lira order is for super admins; on a dollar order a warehouse manager keeps it',
    run: at('USD', 120, async (w) => {
      const dollar = (await w.create({ currency: 'USD', lines: [{ productId: w.product.id, requestedQuantity: 1, unitPrice: 45 }] })).id;
      await setOrderCurrency(w.prisma, 'SYP_NEW');
      const lira = (await w.create({ currency: 'SYP' })).id;
      assert.equal((await refusalOf(press(w, lira, 9, w.manager))).code, 'DOLLAR_PRICE_FORBIDDEN');
      assert.deepEqual(await feeOf(w, lira), [2.5, 2.5, 300]);

      const bulk = await w.app.get(OmsBulkService).adjustShippingFeeBulk(w.manager, { ids: [lira, dollar], shippingFee: 6, reason: 'New price' } as never);
      assert.deepEqual([bulk.updated, bulk.failed, bulk.failures[0].id], [1, 1, lira]);
      assert.match(bulk.failures[0].error, /Only a super admin/);
      assert.doesNotMatch(JSON.stringify(bulk.failures), /2\.5/);
      assert.deepEqual([(await feeOf(w, dollar))[0], (await feeOf(w, lira))[0]], [6, 2.5]);

      await press(w, lira, 4);
      assert.deepEqual(await feeOf(w, lira), [4, 4, 480]);
    }),
  },
  {
    name: 'A6: "needs attention": the dollar value of a lira order is neither shown to nor entered by anybody but a super admin',
    run: at('SYP_NEW', 120, async (w) => {
      const missing = w.app.get(MissingValuesService);
      const { id } = await w.create({ currency: 'SYP', ...NO_PRICE });
      const [mark] = await openMarks(w, id);
      const mine = async (who: typeof w.admin, status: 'open' | 'resolved') =>
        (await missing.list(who, { status, companyId: w.company.id } as never)).items.find((i) => i.entityId === id)!;
      assert.deepEqual([(await mine(w.manager, 'open')).correctable, (await mine(w.admin, 'open')).correctable], [false, true]);
      const correct = (who: typeof w.admin) => missing.bulkCorrect(who, { ids: [mark.id], value: '3.75', reason: 'Agreed with the client' } as never);
      assert.equal((await refusalOf(correct(w.manager))).code, 'DOLLAR_PRICE_FORBIDDEN');
      await correct(w.admin);
      assert.deepEqual(await feeOf(w, id), [3.75, 3.75, 450]);
      assert.deepEqual([(await mine(w.manager, 'resolved')).correctedValue, (await mine(w.admin, 'resolved')).correctedValue], [null, '3.75']);
    }),
  },
];

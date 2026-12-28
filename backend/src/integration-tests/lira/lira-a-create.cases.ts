/** D-162 (task A4): every place that creates an order gives it the currency of the moment, and the estimate rate. */
import assert from 'node:assert/strict';

import { estimatedFee } from '../../common/money/order-currency';
import { OrderCurrencySwitchService } from '../../modules/money/order-currency-switch.service';
import { OutboundService } from '../../modules/outbound/outbound.service';
import { HOMS, liraWorld, type LiraWorld } from './lira-app';
import { setOrderCurrency, setRate, type LiraCase, type LiraCtx } from './lira-harness';

export const refusalOf = async (p: Promise<unknown>): Promise<{ code?: string; message?: string; fields?: Record<string, string> }> => {
  try {
    await p;
  } catch (err) {
    const body = (err as { getResponse?: () => unknown }).getResponse?.();
    return typeof body === 'object' && body ? body : { message: String(body ?? err) };
  }
  return { code: 'accepted' };
};

/** `fn` with this switch and this rate; the harness puts both back at the end of the suite. */
export const at = (currency: 'USD' | 'SYP_NEW', rate: number | null, fn: (w: LiraWorld, ctx: LiraCtx) => Promise<void>) => async (ctx: LiraCtx) => {
  const w = await liraWorld(ctx.prisma);
  await setOrderCurrency(ctx.prisma, currency);
  await setRate(ctx.prisma, rate);
  await fn(w, ctx);
};
const money = (o: { currency: string | null; codAmount: unknown; feeEstimateRate?: unknown; shippingFee?: unknown }) => [
  o.currency, o.codAmount === null ? null : Number(o.codAmount), o.feeEstimateRate == null ? null : Number(o.feeEstimateRate), Number(o.shippingFee),
];

export const liraCreateCases: LiraCase[] = [
  {
    name: 'A4 1, 14: switch on dollars: USD or no currency, from the admin and the shop, as before, without an estimate rate',
    run: at('USD', 120, async (w) => {
      for (const who of ['admin', 'shop'] as const) {
        for (const currency of ['USD', undefined]) {
          const o = await w.read((await w.create({ currency, lines: [{ productId: w.product.id, requestedQuantity: 2, unitPrice: 45 }] }, who)).id);
          assert.deepEqual(money(o), ['USD', 90, null, 2.5]);
        }
      }
    }),
  },
  {
    name: 'A4 2, 11: switch on lira, 2 x 1,500: 3,000 lira on the online order and its warehouse order; fee in dollars, rate 120 kept',
    run: at('SYP_NEW', 120, async (w) => {
      for (const who of ['admin', 'shop'] as const) {
        const { id } = await w.create({ currency: 'SYP' }, who);
        assert.deepEqual(money(await w.read(id)), ['SYP_NEW', 3000, 120, 2.5]);
        await w.approve(id);
        const o = await w.read(id);
        assert.deepEqual([o.outboundOrder!.currency, Number(o.outboundOrder!.codAmount), Number(o.outboundOrder!.lines[0].unitPrice)], ['SYP_NEW', 3000, 1500]);
        assert.equal(estimatedFee(o.shippingFee, o.feeEstimateRate)?.toString(), '300');
      }
    }),
  },
  {
    name: 'A4 3: switch on lira, a request in dollars, old lira, euro or nothing: refused with one code, nothing saved',
    run: at('SYP_NEW', 120, async (w) => {
      const before = await w.countOrders();
      for (const who of ['admin', 'shop'] as const) {
        for (const currency of ['USD', 'SYP_OLD', 'EUR', undefined]) {
          assert.equal((await refusalOf(w.create({ currency }, who))).code, 'ORDER_CURRENCY_CHANGED', `${who} ${currency}`);
        }
      }
      assert.equal(await w.countOrders(), before);
    }),
  },
  {
    name: 'A4 4: a lira price or discount with decimals is refused at its field',
    run: at('SYP_NEW', 120, async (w) => {
      const line = (over: object) => ({ currency: 'SYP', lines: [{ productId: w.product.id, requestedQuantity: 2, unitPrice: 1500, ...over }] });
      const price = await refusalOf(w.create(line({ unitPrice: 1500.5 })));
      assert.deepEqual([price.code, Object.keys(price.fields ?? {})], ['WHOLE_LIRA', ['lines.0.unitPrice']]);
      const discount = await refusalOf(w.create(line({ discountAmount: 0.25 })));
      assert.deepEqual([discount.code, Object.keys(discount.fields ?? {})], ['WHOLE_LIRA', ['lines.0.discountAmount']]);
    }),
  },
  {
    name: 'A4: a weighed product whose lira total is not whole is refused at its line; a whole total is saved',
    run: at('SYP_NEW', 120, async (w, { prisma }) => {
      const kilo = await prisma.product.create({
        data: { companyId: w.company.id, sku: `${w.sku}-KG-${Date.now()}`, name: 'Coffee', uom: 'kg', trackingType: 'none', status: 'active', weightKg: 1 },
      });
      const line = (requestedQuantity: number) => ({ currency: 'SYP', lines: [{ productId: kilo.id, requestedQuantity, unitPrice: 1500 }] });
      const refused = await refusalOf(w.create(line(0.333)));
      assert.deepEqual([refused.code, Object.keys(refused.fields ?? {})], ['WHOLE_LIRA', ['lines.0.unitPrice']]);
      assert.equal(Number((await w.read((await w.create(line(0.5))).id)).codAmount), 750);
    }),
  },
  {
    name: 'A4: an online order is never linked to a warehouse order in the other currency',
    run: async (ctx) => {
      let outboundOrderId = '';
      await at('USD', 120, async (w) => {
        const made = await w.app.get(OutboundService).create(
          w.admin,
          { companyId: w.company.id, destinationAddress: 'Damascus', requiredShipDate: w.form().requiredShipDate, lines: [{ productId: w.product.id, requestedQuantity: 2 }] } as never,
          { pendingClientApproval: true },
        );
        outboundOrderId = (made as unknown as { id: string }).id;
      })(ctx);
      await at('SYP_NEW', 120, async (w) => {
        const before = await w.countOrders();
        assert.equal((await refusalOf(w.create({ currency: 'SYP', outboundOrderId }))).code, 'ORDER_CURRENCY_FIXED');
        assert.equal(await w.countOrders(), before);
      })(ctx);
    },
  },
  {
    name: 'A4 5: a prepaid lira order without prices has no COD, not 0',
    run: at('SYP_NEW', 120, async (w) => {
      const { id } = await w.create({ currency: 'SYP', paymentMethod: 'PREPAID', lines: [{ productId: w.product.id, requestedQuantity: 1 }] }, 'shop');
      const o = await w.read(id);
      assert.deepEqual([o.currency, o.codAmount, o.lines[0].unitPrice], ['SYP_NEW', null, null]);
    }),
  },
  {
    name: 'A4 8: made in dollars, approved after the switch: its warehouse order is in dollars',
    run: async (ctx) => {
      let id = '';
      await at('USD', 120, async (w) => void ({ id } = await w.create({ currency: 'USD', lines: [{ productId: w.product.id, requestedQuantity: 1, unitPrice: 45 }] })))(ctx);
      await at('SYP_NEW', 120, async (w) => {
        await w.approve(id);
        const o = await w.read(id);
        assert.deepEqual([o.currency, o.outboundOrder!.currency, Number(o.outboundOrder!.codAmount), o.feeEstimateRate], ['USD', 'USD', 45, null]);
      })(ctx);
    },
  },
  {
    name: 'A4 9: orders sent while somebody presses the switch are fully dollars or fully lira, never a mix',
    run: at('USD', 120, async (w, { prisma }) => {
      const toLira = w.app.get(OrderCurrencySwitchService).switchTo({ to: 'SYP_NEW', typed: 'lira', acceptWarnings: true }, w.admin);
      const sent = await Promise.allSettled([
        ...Array.from({ length: 4 }, () => w.create({ currency: 'USD', lines: [{ productId: w.product.id, requestedQuantity: 1, unitPrice: 45 }] })),
        toLira,
        ...Array.from({ length: 4 }, () => w.create({ currency: 'SYP' })),
      ]);
      const saved = sent.flatMap((s) => (s.status === 'fulfilled' && 'orderNumber' in (s.value as object) ? [(s.value as { id: string }).id] : []));
      for (const o of await prisma.omsOrder.findMany({ where: { id: { in: saved } } })) {
        assert.ok(['USD,45,', 'SYP_NEW,3000,120'].includes([o.currency, Number(o.codAmount), o.feeEstimateRate ?? ''].join()), JSON.stringify(money(o)));
      }
    }),
  },
  {
    name: 'A4 10: a very large COD is saved in full',
    run: at('SYP_NEW', 120, async (w) => {
      const { id } = await w.create({ currency: 'SYP', lines: [{ productId: w.product.id, requestedQuantity: 1, unitPrice: 99_999_999 }] });
      assert.equal((await w.read(id)).codAmount?.toString(), '99999999');
    }),
  },
  {
    name: 'A4 12, 15: another rate later changes no saved order; a new order takes the new rate',
    run: async (ctx) => {
      let first = '';
      const estimate = async (w: LiraWorld, id: string) => {
        const o = await w.read(id);
        return [Number(o.feeEstimateRate), Number(estimatedFee(o.shippingFee, o.feeEstimateRate))];
      };
      await at('SYP_NEW', 120, async (w) => void ({ id: first } = await w.create({ currency: 'SYP' })))(ctx);
      await at('SYP_NEW', 140, async (w) => {
        const { id } = await w.create({ currency: 'SYP' });
        assert.deepEqual([await estimate(w, first), await estimate(w, id)], [[120, 300], [140, 350]]);
      })(ctx);
      await at('SYP_NEW', 50, async (w) => {
        const { id } = await w.create({ currency: 'SYP', shippingFee: 10, ...HOMS });
        const o = await w.read(id);
        assert.equal(estimatedFee(10, o.feeEstimateRate)?.toString(), '500', 'the dictated example: $10 at 50');
      })(ctx);
    },
  },
  {
    name: 'A4 13: no rate, or a stored rate nobody can mean: the order is saved, without an estimate rate',
    run: async (ctx) => {
      for (const rate of [null, 5, 14500]) {
        await at('SYP_NEW', rate, async (w) => {
          const o = await w.read((await w.create({ currency: 'SYP' }, 'shop')).id);
          assert.deepEqual(money(o), ['SYP_NEW', 3000, null, 2.5]);
        })(ctx);
      }
    },
  },
  {
    name: 'A4: a warehouse-only order takes the currency of the switch, although no form sends one',
    run: async (ctx) => {
      for (const currency of ['USD', 'SYP_NEW'] as const) {
        await at(currency, 120, async (w, { prisma }) => {
          const outbound = w.app.get(OutboundService);
          const plain = (await outbound.create(
            w.admin,
            { companyId: w.company.id, destinationAddress: 'Damascus', requiredShipDate: w.form().requiredShipDate, lines: [{ productId: w.product.id, requestedQuantity: 1 }] } as never,
            { pendingClientApproval: true },
          )) as unknown as { id: string };
          const quick = await outbound.quickDirectedOutbound(w.admin, {
            companyId: w.company.id, warehouseId: w.warehouse.id, productCode: w.sku, quantity: 1, reasonCode: 'other',
          } as never);
          const ids = [plain.id, (quick as unknown as { orderId?: string; order?: { id: string } }).orderId ?? (quick as unknown as { order: { id: string } }).order.id];
          const rows = await prisma.outboundOrder.findMany({ where: { id: { in: ids } }, select: { currency: true } });
          assert.deepEqual(rows.map((r) => r.currency), [currency, currency]);
        })(ctx);
      }
    },
  },
  {
    name: 'A4: an online order mirrored from a warehouse order copies its currency, with the estimate rate of the moment',
    run: at('SYP_NEW', 120, async (w, { prisma }) => {
      const outbound = w.app.get(OutboundService);
      const made = (await outbound.create(
        w.admin,
        { companyId: w.company.id, destinationAddress: 'Damascus', requiredShipDate: w.form().requiredShipDate, lines: [{ productId: w.product.id, requestedQuantity: 2 }] } as never,
        { pendingClientApproval: true, oms: { paymentMethod: 'COD', codAmount: 3000, currency: 'SYP', lineExtras: [{ unitPrice: 1500, lineTotal: 3000 }] } },
      )) as unknown as { id: string };
      const o = await prisma.omsOrder.findFirstOrThrow({ where: { outboundOrderId: made.id }, include: { outboundOrder: true } });
      assert.deepEqual([o.currency, o.outboundOrder!.currency, Number(o.feeEstimateRate)], ['SYP_NEW', 'SYP_NEW', 120]);
      const dollars = outbound.create(
        w.admin,
        { companyId: w.company.id, destinationAddress: 'Damascus', requiredShipDate: w.form().requiredShipDate, lines: [{ productId: w.product.id, requestedQuantity: 1 }] } as never,
        { pendingClientApproval: true, oms: { paymentMethod: 'COD', codAmount: 45, currency: 'USD' } },
      );
      assert.equal((await refusalOf(dollars)).code, 'ORDER_CURRENCY_CHANGED');
    }),
  },
  {
    name: 'A4: on a lira order only a super admin sets the dollar fee while creating',
    run: at('SYP_NEW', 120, async (w) => {
      const byManager = w.orders.create(w.manager, w.form({ currency: 'SYP', shippingFee: 9 }) as never);
      assert.equal((await refusalOf(byManager)).code, 'DOLLAR_PRICE_FORBIDDEN');
      assert.ok(await w.orders.create(w.manager, w.form({ currency: 'SYP' }) as never));
    }),
  },
];

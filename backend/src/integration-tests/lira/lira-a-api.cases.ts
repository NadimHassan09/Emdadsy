/** D-167 (task A9): an order by API names its currency; nothing is guessed. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { ExternalOmsService } from '../../modules/client-portal/external-api/external-oms.service';
import { OrderIntakeLogService } from '../../modules/order-intake-log/order-intake-log.service';
import { ShippingGeoService } from '../../modules/shipping/shipping-geo.service';
import { at, refusalOf } from './lira-a-create.cases';
import type { LiraWorld } from './lira-app';
import { setOrderCurrency, setRate, type LiraCase } from './lira-harness';

const api = (w: LiraWorld) => {
  w.app.get(ShippingGeoService).lookupBoundary = async () => null as never; // no map searches from a test
  return w.app.get(ExternalOmsService);
};
const body = (w: LiraWorld, over: object = {}) =>
  ({
    externalOrderId: `API-${randomUUID().slice(0, 8)}`,
    requiredShipDate: new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10),
    recipientName: 'Api Test',
    countryCode: '963',
    recipientPhone: '944123456',
    paymentMethod: 'COD',
    address: { governorate: 'دمشق', city: 'دمشق', neighborhood: 'أبو رمانة' },
    lines: [{ sku: w.sku, quantity: 2, unitPrice: 1500 }],
    ...over,
  }) as never;
type Answer = { orderNumber: string; currency: string; subtotal: string; shippingFee: string | null; idempotentReplay?: boolean };
const send = (w: LiraWorld, b: never) => api(w).create(w.client, b) as unknown as Promise<Answer>;
const saved = (w: LiraWorld, orderNumber: string) => w.prisma.omsOrder.findFirstOrThrow({ where: { orderNumber } });

export const liraApiCases: LiraCase[] = [
  {
    name: 'A9 1: switch on dollars: no currency, or USD, is a dollar order, as before',
    run: at('USD', 120, async (w) => {
      for (const currency of [{}, { currency: 'USD' }]) {
        const a = await send(w, body(w, { ...currency, lines: [{ sku: w.sku, quantity: 2, unitPrice: 45 }] }));
        const o = await saved(w, a.orderNumber);
        const read = (await api(w).findOne(w.client, o.id)) as unknown as Answer;
        assert.deepEqual([a.currency, Number(a.subtotal), Number(read.shippingFee), o.currency, Number(o.codAmount)], ['USD', 90, 2.5, 'USD', 90]);
      }
    }),
  },
  {
    name: 'A9 2: switch on lira, SYP, 2 x 1500: a lira order of 3,000; the answers say SYP and carry no dollars, no rate and no database code',
    run: at('SYP_NEW', 120, async (w) => {
      const b = body(w, { currency: 'SYP' });
      const a = await send(w, b);
      const o = await saved(w, a.orderNumber);
      assert.deepEqual([o.currency, Number(o.codAmount), Number(o.feeEstimateRate), Number(o.shippingFee)], ['SYP_NEW', 3000, 120, 2.5]);
      const list = await api(w).list(w.client, { limit: 20, offset: 0 } as never);
      const row = list.items.find((i) => i.orderNumber === a.orderNumber);
      const one = await api(w).findOneByLookup(w.client, { orderNumber: a.orderNumber });
      const byId = await api(w).findOneByLookup(w.client, { externalOrderId: (b as { externalOrderId: string }).externalOrderId });
      const again = await send(w, b);
      assert.equal(again.idempotentReplay, true);
      for (const answer of [a, row, one, byId, again]) {
        assert.equal((answer as Answer).currency, 'SYP');
        assert.doesNotMatch(JSON.stringify(answer), /SYP_NEW|USD|2\.5|"120|:120\b|3002/);
      }
      assert.equal(Number((row as { total?: string }).total), 3000);
    }),
  },
  {
    name: 'A9 3, 4: switch on lira, a dollar order or an unknown currency: refused at the currency field, nothing saved',
    run: at('SYP_NEW', 120, async (w) => {
      const before = await w.countOrders();
      for (const currency of [undefined, 'USD', 'EUR', 'SYP_OLD', 5]) {
        const r = await refusalOf(send(w, body(w, { currency })));
        assert.deepEqual([r.code, Object.keys(r.fields ?? {})], ['VALIDATION_ERROR', ['currency']], String(currency));
      }
      assert.equal(await w.countOrders(), before);
    }),
  },
  {
    name: 'A9 6: a dollar order sent again after the switch: the old order comes back, still in dollars, not a second one',
    run: at('USD', 120, async (w) => {
      const b = body(w, { lines: [{ sku: w.sku, quantity: 1, unitPrice: 45 }] });
      const first = await send(w, b);
      await setOrderCurrency(w.prisma, 'SYP_NEW');
      await setRate(w.prisma, 130);
      const before = await w.countOrders();
      const again = await send(w, b);
      assert.deepEqual([again.orderNumber, again.currency, Number(again.subtotal), again.idempotentReplay], [first.orderNumber, 'USD', 45, true]);
      assert.equal(await w.countOrders(), before);
    }),
  },
  {
    name: 'A9 7: the intake log shows the currency each attempt came with, or none',
    run: at('SYP_NEW', 120, async (w) => {
      const log = (parsedBody: object | undefined, channel = 'api') =>
        w.prisma.orderIntakeLog.create({
          data: { receivedAt: new Date(), channel, outcome: 'refused', method: 'POST', path: '/api/v1/oms/orders', companyId: w.company.id, codAmount: '3000', parsedBody },
        });
      const rows = [await log({ currency: 'SYP' }), await log({ currency: 'USD' }), await log({ lines: [] }), await log({ currency: 5 }), await log(undefined), await log({}, 'client_import')];
      const service = w.app.get(OrderIntakeLogService);
      const { items } = await service.list({ companyId: w.company.id } as never);
      const shown = rows.map((r) => items.find((i) => i.id === r.id)?.currency);
      assert.deepEqual(shown, ['SYP', 'USD', 'none', '5', null, null]);
      assert.equal((await service.detail(rows[2].id)).currency, 'none');
    }),
  },
];

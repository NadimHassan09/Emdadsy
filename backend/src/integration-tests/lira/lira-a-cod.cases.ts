/** D-165 (task A7): a lira COD needs no rate, and two currencies are never one number. */
import assert from 'node:assert/strict';

import { Prisma } from '@prisma/client';
import ExcelJS from 'exceljs';

import { CodRecordsService } from '../../modules/cod/cod-records.service';
import { at, refusalOf } from './lira-a-create.cases';
import type { LiraWorld } from './lira-app';
import { countQueries, setOrderCurrency, setRate, type LiraCase } from './lira-harness';

const cod = (w: LiraWorld) => w.app.get(CodRecordsService);
const USD_LINE = (w: LiraWorld, unitPrice = 45.5) => ({ currency: 'USD', lines: [{ productId: w.product.id, requestedQuantity: 1, unitPrice }] });

/** Delivered, with its COD record made the way every delivery makes it. */
async function delivered(w: LiraWorld, over: object = { currency: 'SYP' }) {
  const { id } = await w.create(over);
  await w.prisma.omsOrder.update({ where: { id }, data: { status: 'delivered', deliveredAt: new Date() } });
  const record = await cod(w).generateForDeliveredOrder(w.admin, id);
  return { id, codId: record?.id ?? '' };
}
/** One delivered COD of 3,000 lira and one of 45.50 dollars in the shop, and nothing else. */
async function both(w: LiraWorld) {
  await w.prisma.omsOrder.updateMany({ where: { companyId: w.company.id, status: 'delivered' }, data: { status: 'cancelled' } });
  await setOrderCurrency(w.prisma, 'USD');
  const dollar = await delivered(w, USD_LINE(w));
  await setOrderCurrency(w.prisma, 'SYP_NEW');
  return { dollar, lira: await delivered(w) };
}
const mine = (w: LiraWorld, over: object = {}) => ({ companyId: w.company.id, limit: 50, offset: 0, ...over }) as never;
const set = (w: LiraWorld, id: string, amount: number) => cod(w).setAmount(id, w.manager, { amount, reason: 'Broken units' } as never);
/** 3,045.50 however it is written. */
const MIXED = /3[,.]?045/;

export const liraCodCases: LiraCase[] = [
  {
    name: 'A7 1: a delivered lira order gets its COD of 3,000 lira with no rate in the system, and no dollar value',
    run: at('SYP_NEW', 120, async (w) => {
      await setRate(w.prisma, null);
      const { id } = await delivered(w);
      const row = await w.prisma.codRecord.findUniqueOrThrow({ where: { omsOrderId: id } });
      assert.deepEqual([row.currency, Number(row.originalAmount), row.accountAmount, row.accountFxRate, row.accountFxSource], ['SYP_NEW', 3000, null, null, null]);
      assert.deepEqual([(await w.read(id)).codGenerationStatus, (await w.read(id)).codGenerationError], ['ok', null]);
    }),
  },
  {
    name: 'A7 2: a delivered dollar order as before',
    run: at('USD', 120, async (w) => {
      const { id } = await delivered(w, USD_LINE(w));
      const row = await w.prisma.codRecord.findUniqueOrThrow({ where: { omsOrderId: id } });
      assert.deepEqual([row.currency, Number(row.originalAmount), Number(row.accountAmount), row.accountFxRate], ['USD', 45.5, 45.5, null]);
    }),
  },
  {
    name: 'A7 3: the COD cards: one total per currency; the old amounts are dollars only; the same number of queries for more records',
    run: at('USD', 120, async (w, ctx) => {
      const { dollar, lira } = await both(w);
      for (const x of [dollar, lira]) await cod(w).setStatus(x.codId, w.admin, 'available');
      const counts = await cod(w).statusCounts(w.admin, mine(w));
      assert.deepEqual(counts.byCurrency, [
        { status: 'available', currency: 'USD', count: 1, amount: '45.50' },
        { status: 'available', currency: 'SYP_NEW', count: 1, amount: '3000' },
      ]);
      assert.deepEqual([counts.amounts.available, counts.amounts.allValid, counts.available, counts.all], ['45.50', '45.50', 2, 2]);
      assert.doesNotMatch(JSON.stringify(counts), MIXED);
      // A correction in one currency changes only that currency's total.
      await set(w, lira.codId, 2500);
      await set(w, dollar.codId, 40.25);
      assert.deepEqual((await cod(w).statusCounts(w.admin, mine(w))).byCurrency.map((r) => r.amount), ['40.25', '2500']);

      const calls = () => countQueries(ctx, () => cod(w).statusCounts(w.admin, mine(w)));
      const listCalls = () => countQueries(ctx, () => cod(w).list(w.admin, mine(w)));
      const few = [await calls(), await listCalls()];
      for (let i = 0; i < 5; i += 1) await cod(w).setStatus((await delivered(w)).codId, w.admin, 'available');
      assert.deepEqual([await calls(), await listCalls()], few);
    }),
  },
  {
    name: 'A7 4: an amount is compared inside one currency; a request that names none means dollars, as before',
    run: at('USD', 120, async (w) => {
      const { dollar, lira } = await both(w);
      const found = async (over: object) => (await cod(w).list(w.admin, mine(w, over))).items.map((i) => i.omsOrderId);
      assert.deepEqual(await found({ amountMin: 1000, amountMax: 5000, amountCurrency: 'SYP' }), [lira.id]);
      assert.deepEqual(await found({ amountMin: 1000, amountMax: 5000, amountCurrency: 'USD' }), []);
      assert.deepEqual(await found({ amountMin: 10 }), [dollar.id]);
      assert.equal((await found({})).length, 2);
      assert.match((await refusalOf(found({ amountMin: 10, amountCurrency: 'EUR' }))).message ?? '', /USD or SYP/);
      assert.equal((await cod(w).statusCounts(w.admin, mine(w, { amountMin: 10, amountCurrency: 'SYP' }))).all, 1);
    }),
  },
  {
    name: 'A7 6: a lira COD is whole: 2,500.50 and a correction of 0.5 are refused, 2,500 is saved; the dollar COD keeps its cents',
    run: at('USD', 120, async (w) => {
      const { dollar, lira } = await both(w);
      const adjust = (id: string, amount: number) => cod(w).addManualAdjustment(id, w.admin, { amount, reason: 'Broken units' } as never);
      assert.equal((await refusalOf(set(w, lira.codId, 2500.5))).code, 'WHOLE_LIRA');
      assert.equal((await refusalOf(adjust(lira.codId, 0.5))).code, 'WHOLE_LIRA');
      assert.equal((await set(w, lira.codId, 2500)).codAmount, '2500');
      assert.equal((await adjust(lira.codId, -500)).currentAmount, '2000');
      assert.equal((await set(w, dollar.codId, 40.25)).codAmount, '40.25');
      // Before the delivery there is no COD record: the order's own amount follows the same rule.
      const { id } = await w.create({ currency: 'SYP' });
      assert.equal((await refusalOf(cod(w).setOrderCodAmount(id, w.manager, { amount: 10.5, reason: 'Broken units' } as never))).code, 'WHOLE_LIRA');
    }),
  },
  {
    name: 'A7 7: a lira COD of 0 (everything broken) is accepted; broken units take whole lira off',
    run: at('SYP_NEW', 120, async (w) => {
      const a = await delivered(w);
      const off = await cod(w).setAmount(a.codId, w.manager, { brokenUnits: [{ productId: w.product.id, quantity: 1 }], reason: 'One broken' } as never);
      assert.equal(off.codAmount, '1500');
      assert.equal((await set(w, a.codId, 0)).codAmount, '0');
      const half = { brokenUnits: [{ productId: w.product.id, quantity: 0.333 }], reason: 'Part broken' };
      assert.equal((await refusalOf(cod(w).setAmount((await delivered(w)).codId, w.manager, half as never))).code, 'WHOLE_LIRA');
    }),
  },
  {
    name: 'A7 8: Excel and CSV of the COD list: one block and one total per currency, never the database code',
    run: at('USD', 120, async (w) => {
      await both(w);
      const book = new ExcelJS.Workbook();
      await book.xlsx.load((await cod(w).exportXlsx(w.admin, mine(w))).buffer as never);
      const text = book.worksheets.flatMap((s) => s.getSheetValues().flatMap((r) => (Array.isArray(r) ? r : []))).filter((v) => v != null).join(' | ');
      assert.match(text, /new Syrian pounds/);
      assert.match(text, /US dollars/);
      assert.doesNotMatch(text, /SYP_NEW/);
      assert.doesNotMatch(text, MIXED);
      const csv = (await cod(w).exportCsv(w.admin, mine(w))).body;
      assert.match(csv, /3000,"?SYP"?,/);
      assert.match(csv, /45\.5,"?USD"?,/);
      assert.doesNotMatch(csv, /SYP_NEW/);
    }),
  },
  {
    name: 'A7 9: a delivered prepaid order has no COD record',
    run: at('SYP_NEW', 120, async (w) => {
      const { id } = await delivered(w, { currency: 'SYP', paymentMethod: 'PREPAID' });
      assert.equal(await w.prisma.codRecord.count({ where: { omsOrderId: id } }), 0);
    }),
  },
  {
    name: 'A7 10: returns of lira orders: a part takes its lira off, a whole order closes the COD; an uneven part is rounded to a whole lira',
    run: at('SYP_NEW', 120, async (w) => {
      const part = async (amount: string) => {
        const { id } = await delivered(w);
        const row = await w.prisma.omsReturn.create({ data: { companyId: w.company.id, omsOrderId: id, status: 'completed', createdBy: w.admin.id } as never });
        const res = await cod(w).createReturnAdjustment({ user: w.admin, omsReturnId: row.id, companyId: w.company.id, omsOrderId: id, amount: new Prisma.Decimal(amount) });
        return res?.currentAmount;
      };
      assert.deepEqual([await part('1500'), await part('499.5')], ['1500', '2500']);
      const whole = await delivered(w);
      assert.equal((await cod(w).markReturnedForOrder(whole.id, w.admin))?.status, 'returned');
    }),
  },
  {
    name: "A7 11: the shop's COD page and export: a total per currency, no mixed number, no database code",
    run: at('USD', 120, async (w) => {
      await both(w);
      const report = await w.shop.codReport(w.client, { offset: 0, limit: 50 } as never);
      assert.deepEqual(report.summary.totals, [{ currency: 'USD', amount: '45.50' }, { currency: 'SYP', amount: '3000' }]);
      assert.equal(Number(report.summary.totalCodAmount), 45.5);
      assert.deepEqual(report.items.map((i) => [i.codAmount, i.currency]), [['3000', 'SYP'], ['45.5', 'USD']]);
      assert.doesNotMatch(JSON.stringify(report), /SYP_NEW|exchange|rate/i);
      const csv = String((await w.shop.exportCodReport(w.client, {} as never, 'csv')).body);
      assert.match(csv, /3000,"?SYP"?,/);
      assert.doesNotMatch(csv, /SYP_NEW/);
      assert.doesNotMatch(csv, MIXED);
    }),
  },
];

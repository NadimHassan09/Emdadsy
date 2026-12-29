/** D-170: the COD of an order that was paid as a returned order and delivered later. */
import { Prisma } from '@prisma/client';

import type { EligibleItem } from './eligibility-source';
import { COD_CORRECTED_BEFORE, isLateCodLine, paidWithoutCod, withLateCod } from './late-cod';
import { editableAmountFields } from './settlement-amounts';
import { builderPick } from './settlement-builder';
import { buildStatement, lineFlags, type StatementLineInput } from './settlement-statement';

const D = (v: string | number) => new Prisma.Decimal(v);

const item = (over: Partial<EligibleItem> = {}): EligibleItem => ({
  sourceType: 'oms_order', sourceId: 'o-1', lineType: 'oms_order', companyId: 'c-1', currency: 'USD', description: 'Order OMS-1', occurredAt: new Date(),
  codRecordId: 'cod-1', codAmount: '30.00', fulfillmentFee: '1.00', shippingFee: '10.00', codFee: '3.00', carrierCost: '4.00',
  ruleSnapshot: { eligibility: 'oms_delivered_cod_available', flags: ['date_missing'] },
  ...over,
});
const paidLine = (over: Record<string, unknown> = {}) => ({
  id: 'l-1', sourceId: 'o-1', codRecordId: null, codAmount: D(0), ruleSnapshot: { eligibility: 'oms_returned' },
  settlement: { number: 'STL-2026-00001' }, corrections: [], ...over,
});
const db = (lines: unknown[], edits: unknown[] = []) =>
  ({ settlementLine: { findMany: jest.fn().mockResolvedValue(lines) }, orderEditCorrection: { groupBy: jest.fn().mockResolvedValue(edits) } }) as never;

describe('D-170 the paid line decides', () => {
  it.each([
    ['its fees as a returned order, no COD', paidLine(), true],
    ['a COD amount without its link (paid before D-170)', paidLine({ codAmount: D(30) }), false],
    ['a linked COD of 0', paidLine({ codRecordId: 'cod-1' }), false],
    ['a delivered prepaid order (D-151 pays the difference)', paidLine({ ruleSnapshot: { eligibility: 'oms_delivered_no_cod' } }), false],
    ['no snapshot', paidLine({ ruleSnapshot: null }), false],
  ])('%s', (_name, line, expected) => expect(paidWithoutCod(line as never)).toBe(expected));
});

describe('D-170 the item becomes its COD and COD fee only', () => {
  it('the other fees were charged on the settlement it names', async () => {
    const [got] = await withLateCod(db([paidLine()]), 'c-1', [item()]);
    expect(got).toMatchObject({
      codRecordId: 'cod-1', codAmount: '30.00', codFee: '3.00', fulfillmentFee: 0, shippingFee: 0, carrierCost: null,
      lateCod: { paidLineId: 'l-1', settlementNumber: 'STL-2026-00001' },
    });
    expect(got.ruleSnapshot.flags).toEqual(['date_missing']);
  });

  it('every other item stays the same object, and nothing is read without a COD', async () => {
    const other = [item(), item({ sourceId: 'o-2', codRecordId: null })];
    expect(await withLateCod(db([paidLine({ codAmount: D(30) })]), 'c-1', other)).toBe(other);
    const none = db([]);
    await withLateCod(none, 'c-1', [item({ codRecordId: null })]);
    expect((none as { settlementLine: { findMany: jest.Mock } }).settlementLine.findMany).not.toHaveBeenCalled();
  });

  it.each([
    ['a hand-typed correction in the shop\'s favour', db([paidLine({ corrections: [{ id: 'x' }] })]), true],
    ['an order edit that already sent COD to a settlement', db([paidLine()], [{ sourceId: 'o-1', _sum: { difference: D(30) } }]), true],
    ['an order edit that was undone', db([paidLine()], [{ sourceId: 'o-1', _sum: { difference: D(0) } }]), false],
  ])('%s', async (_name, from, left) => {
    const items = await withLateCod(from, 'c-1', [item()]);
    expect((items[0].ruleSnapshot.flags as string[]).includes(COD_CORRECTED_BEFORE)).toBe(left);
    const pick = builderPick(items);
    expect([pick.take.length, pick.skipped.length, pick.corrected.length]).toEqual(left ? [0, 0, 1] : [1, 0, 0]);
  });
});

describe('D-170 the line that pays it', () => {
  const line: StatementLineInput = {
    id: 'l-2', lineType: 'correction', sourceType: null, sourceId: null, codRecordId: 'cod-1', description: 'Order OMS-1', occurredAt: null,
    codAmount: D(30), fulfillmentFee: D(0), shippingFee: D(0), codFee: D(3), subscriptionFee: D(0), adjustment: D(0), carrierCost: null,
    net: D(27), reason: 'Delivered after its return. STL-2026-00001 charged its other fees.', correctsLineId: 'l-1', removedAt: null,
  };
  const typed = { ...line, id: 'l-3', codRecordId: null, codAmount: D(0), codFee: D(0), adjustment: D(5), net: D(5) };

  it('has a COD record; a typed correction has none', () => {
    expect([isLateCodLine(line), isLateCodLine(typed), isLateCodLine({ ...line, lineType: 'oms_order' })]).toEqual([true, false, false]);
    expect(editableAmountFields({ lineType: 'correction', codRecordId: 'cod-1' })).toEqual(['codAmount', 'codFee']);
    expect(editableAmountFields({ lineType: 'correction', codRecordId: null })).toEqual(['adjustment']);
  });

  it.each(['admin', 'client'] as const)('stands with the online orders on the %s statement, with its order\'s details', (audience) => {
    const st = buildStatement([line, typed], audience, new Map([['cod-1', { recipient: 'R', products: 'Soap ×1', orderStatus: 'delivered' }]]));
    const rows = Object.fromEntries(st.tables.map((t) => [t.key, t.rows]));
    expect(rows.oms.map((r) => [r.id, r.table, r.recipient, r.codAmount])).toEqual([['l-2', 'oms', 'R', '30.00']]);
    expect(rows.other.map((r) => r.id)).toEqual(['l-3']);
    expect(st.reconciles).toBe(true);
  });

  it('fees of 0 are right on it: only a changed source is flagged', () => {
    expect(lineFlags(line)).toEqual([]);
    expect(lineFlags({ ...line, sourceChangedAt: new Date() })).toEqual(['source_changed']);
  });
});

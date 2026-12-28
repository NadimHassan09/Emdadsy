/**
 * D-143 (owner 2026-12-17): an admin edits every money amount of a settlement line, by line type, with
 * a reason. These are the pure rules: which fields a line type has, how an edit is checked, how the
 * line's amounts follow, and how a refresh keeps the edited amounts.
 */
import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import {
  editableAmountFields,
  itemAmountsWithOverrides,
  lineAfterAmountEdit,
  planAmountEdit,
  readAmountOverrides,
} from './settlement-amounts';

const D = (v: string | number) => new Prisma.Decimal(v);

type Line = Parameters<typeof lineAfterAmountEdit>[0];

function line(over: Partial<Line> = {}): Line {
  return {
    lineType: 'oms_order',
    currency: 'USD',
    codRecordId: 'cod-1',
    codAmount: D('10.00'),
    fulfillmentFee: D('1.00'),
    shippingFee: D('3.00'),
    codFee: D('1.00'),
    subscriptionFee: D('0.00'),
    adjustment: D('0.00'),
    carrierCost: D('2.00'),
    shippingFeeEdited: false,
    amountOverrides: null,
    ruleSnapshot: { feeSnapshot: { codFeePercent: '10' } },
    ...over,
  };
}

describe('D-143 the amounts each line type has', () => {
  it('D-143 an OMS order with a COD: COD, COD fee, fulfillment, shipping, carrier cost', () => {
    expect(editableAmountFields({ lineType: 'oms_order', codRecordId: 'c' })).toEqual([
      'codAmount',
      'codFee',
      'fulfillmentFee',
      'shippingFee',
      'carrierCost',
    ]);
  });

  it('D-143 an OMS order without a COD record has no COD field', () => {
    expect(editableAmountFields({ lineType: 'oms_order', codRecordId: null })).toEqual([
      'codFee',
      'fulfillmentFee',
      'shippingFee',
      'carrierCost',
    ]);
  });

  it('D-143 outbound: fulfillment, shipping, carrier cost; inbound: fulfillment; subscription: subscription fee', () => {
    expect(editableAmountFields({ lineType: 'outbound_order', codRecordId: null })).toEqual(['fulfillmentFee', 'shippingFee', 'carrierCost']);
    expect(editableAmountFields({ lineType: 'inbound_order', codRecordId: null })).toEqual(['fulfillmentFee']);
    expect(editableAmountFields({ lineType: 'subscription_cycle', codRecordId: null })).toEqual(['subscriptionFee']);
  });

  it('D-143 custom and correction lines: the adjustment only', () => {
    expect(editableAmountFields({ lineType: 'custom', codRecordId: null })).toEqual(['adjustment']);
    expect(editableAmountFields({ lineType: 'correction', codRecordId: null })).toEqual(['adjustment']);
  });
});

describe('D-143 checking an edit', () => {
  it('D-143 keeps only the fields that change', () => {
    const plan = planAmountEdit(line(), { fulfillmentFee: '2.50', shippingFee: '3.00', codFee: '1' });
    expect(Object.keys(plan)).toEqual(['fulfillmentFee']);
    expect(plan.fulfillmentFee?.toFixed(2)).toBe('2.50');
  });

  it('D-143 refuses a field the line type does not have', () => {
    expect(() => planAmountEdit(line({ lineType: 'inbound_order', codRecordId: null }), { shippingFee: '4' })).toThrow(BadRequestException);
    expect(() => planAmountEdit(line(), { subscriptionFee: '4' })).toThrow(/cannot be edited on this line/);
    expect(() => planAmountEdit(line({ codRecordId: null }), { codAmount: '4' })).toThrow(/cannot be edited/);
    expect(() => planAmountEdit(line(), { adjustment: '4' })).toThrow(/cannot be edited/);
  });

  it('D-143 amounts are 0 or more with at most 2 decimals; 0 is allowed (COD included, D-142)', () => {
    expect(() => planAmountEdit(line(), { shippingFee: '-1' })).toThrow(BadRequestException);
    expect(() => planAmountEdit(line(), { shippingFee: '1.234' })).toThrow(BadRequestException);
    expect(() => planAmountEdit(line(), { shippingFee: 'abc' })).toThrow(BadRequestException);
    expect(planAmountEdit(line(), { codAmount: '0' }).codAmount?.toFixed(2)).toBe('0.00');
    expect(planAmountEdit(line(), { carrierCost: '0' }).carrierCost?.toFixed(2)).toBe('0.00');
  });

  it('D-143 a custom or correction adjustment is signed and never 0', () => {
    const custom = line({ lineType: 'custom', codRecordId: null, adjustment: D('5.00') });
    expect(planAmountEdit(custom, { adjustment: '-7.25' }).adjustment?.toFixed(2)).toBe('-7.25');
    expect(() => planAmountEdit(custom, { adjustment: '0' })).toThrow(/cannot be 0/);
  });

  it('D-143 nothing changed is refused, and blank fields are ignored', () => {
    expect(() => planAmountEdit(line(), {})).toThrow(/Nothing changed/);
    expect(() => planAmountEdit(line(), { shippingFee: '3', fulfillmentFee: '' })).toThrow(/Nothing changed/);
  });

  it('D-143 a carrier cost may be entered where none was known', () => {
    expect(planAmountEdit(line({ carrierCost: null }), { carrierCost: '2.00' }).carrierCost?.toFixed(2)).toBe('2.00');
  });
});

describe('D-143 the line after an edit', () => {
  it('D-143 net = COD - (fulfillment + shipping + COD fee + subscription) + adjustment; the carrier cost is not in net', () => {
    const l = line();
    const r = lineAfterAmountEdit(l, planAmountEdit(l, { fulfillmentFee: '2', carrierCost: '9' }));
    expect(r.data.fulfillmentFee.toFixed(2)).toBe('2.00');
    expect(r.data.carrierCost?.toFixed(2)).toBe('9.00');
    expect(r.data.net.toFixed(2)).toBe('4.00');
    expect(r.data.amountOverrides).toEqual({ fulfillmentFee: '2.00', carrierCost: '9.00' });
    expect(r.before).toMatchObject({ fulfillmentFee: '1.00', carrierCost: '2.00', net: '5.00' });
    expect(r.after).toMatchObject({ fulfillmentFee: '2.00', carrierCost: '9.00', net: '4.00' });
  });

  it('D-143 a new COD recomputes the COD fee from the fixed COD % (unless the COD fee was edited)', () => {
    const l = line();
    const r = lineAfterAmountEdit(l, planAmountEdit(l, { codAmount: '25' }));
    expect(r.data.codAmount.toFixed(2)).toBe('25.00');
    expect(r.data.codFee.toFixed(2)).toBe('2.50');
    expect(r.data.net.toFixed(2)).toBe('18.50');
    expect(r.data.amountOverrides).toBeNull();

    const fixed = line({ codFee: D('0.50'), amountOverrides: { codFee: '0.50' } });
    const r2 = lineAfterAmountEdit(fixed, planAmountEdit(fixed, { codAmount: '25' }));
    expect(r2.data.codFee.toFixed(2)).toBe('0.50');

    const both = lineAfterAmountEdit(l, planAmountEdit(l, { codAmount: '25', codFee: '0' }));
    expect(both.data.codFee.toFixed(2)).toBe('0.00');
    expect(both.data.amountOverrides).toEqual({ codFee: '0.00' });
  });

  it('D-143 a COD of 0 makes the COD fee 0 (percentage of 0)', () => {
    const l = line();
    const r = lineAfterAmountEdit(l, planAmountEdit(l, { codAmount: '0' }));
    expect(r.data.codFee.toFixed(2)).toBe('0.00');
    expect(r.data.net.toFixed(2)).toBe('-4.00');
  });

  it('D-143 a shipping fee edit marks the line as edited (FIN-0214) and is not an override', () => {
    const l = line();
    const r = lineAfterAmountEdit(l, planAmountEdit(l, { shippingFee: '5' }));
    expect(r.data.shippingFeeEdited).toBe(true);
    expect(r.data.amountOverrides).toBeNull();
    expect(r.data.net.toFixed(2)).toBe('3.00');
  });

  it('D-143 a custom adjustment edit changes the net', () => {
    const l = line({ lineType: 'custom', codRecordId: null, codAmount: D(0), fulfillmentFee: D(0), shippingFee: D(0), codFee: D(0), carrierCost: null, adjustment: D('5') });
    const r = lineAfterAmountEdit(l, planAmountEdit(l, { adjustment: '-2' }));
    expect(r.data.adjustment.toFixed(2)).toBe('-2.00');
    expect(r.data.net.toFixed(2)).toBe('-2.00');
  });
});

describe('D-143 a refresh keeps the edited amounts', () => {
  const item = { codAmount: '10.00', fulfillmentFee: '1.00', shippingFee: '3.00', codFee: '1.00', subscriptionFee: '0', carrierCost: '2.00' };

  it('D-143 overrides win over the source; other amounts follow it', () => {
    const v = itemAmountsWithOverrides(
      { ...item, fulfillmentFee: '1.50' },
      { shippingFee: D('5'), shippingFeeEdited: true, amountOverrides: { codFee: '0.25', carrierCost: '4.00', subscriptionFee: '7.00' } },
    );
    expect(v).toEqual({
      codAmount: '10.00',
      fulfillmentFee: '1.50',
      shippingFee: D('5'),
      codFee: '0.25',
      subscriptionFee: '7.00',
      carrierCost: '4.00',
    });
  });

  it('D-143 without overrides the source amounts are used (an edited shipping fee is kept, FIN-0214)', () => {
    expect(itemAmountsWithOverrides(item)).toMatchObject({ shippingFee: '3.00', carrierCost: '2.00' });
    expect(itemAmountsWithOverrides(item, { shippingFee: D('4'), shippingFeeEdited: true, amountOverrides: null }).shippingFee).toEqual(D('4'));
  });

  it('D-143 a stored override that is not a clean amount is ignored', () => {
    expect(readAmountOverrides({ fulfillmentFee: '2.00', codFee: 'x', other: '1', carrierCost: 3 })).toEqual({ fulfillmentFee: '2.00' });
    expect(readAmountOverrides(null)).toEqual({});
    expect(readAmountOverrides(['1'])).toEqual({});
  });
});

import { Prisma } from '@prisma/client';

import { addReshipFeeInTx, decideReshipFee } from './reship-fee';

const D = (v: string) => new Prisma.Decimal(v);
const FIXED = new Date('2026-12-01T10:00:00Z');

describe('D-138 A2.2: the client shipping fee is charged per shipping attempt', () => {
  it('a $2 fee becomes $4 on the first re-ship', () => {
    const d = decideReshipFee({ shippingFee: D('2'), clientShippingRateAppliedAt: FIXED, clientShippingRateBreakdown: null });
    expect(d).toMatchObject({ add: true });
    if (d.add) {
      expect(d.attemptFee.toFixed(2)).toBe('2.00');
      expect(d.newFee.toFixed(2)).toBe('4.00');
    }
  });

  it('the next re-ship adds the same attempt fee again ($4 becomes $6)', () => {
    const d = decideReshipFee({
      shippingFee: D('4'),
      clientShippingRateAppliedAt: FIXED,
      clientShippingRateBreakdown: { attemptFee: '2.00' },
    });
    expect(d.add && d.newFee.toFixed(2)).toBe('6.00');
  });

  it('a fee that is not fixed yet is left to the normal fee step', () => {
    expect(decideReshipFee({ shippingFee: D('2'), clientShippingRateAppliedAt: null, clientShippingRateBreakdown: null })).toEqual({
      add: false,
      reason: 'fee_not_fixed',
    });
  });

  it('a zero fee adds nothing', () => {
    expect(decideReshipFee({ shippingFee: D('0'), clientShippingRateAppliedAt: FIXED, clientShippingRateBreakdown: null })).toEqual({
      add: false,
      reason: 'no_fee',
    });
  });

  it('an unreadable stored attempt fee falls back to the current fee', () => {
    const d = decideReshipFee({
      shippingFee: D('2'),
      clientShippingRateAppliedAt: FIXED,
      clientShippingRateBreakdown: { attemptFee: 'abc' },
    });
    expect(d.add && d.newFee.toFixed(2)).toBe('4.00');
  });
});

describe('D-138 A2.2: addReshipFeeInTx writes the fee, the audit row and the order event', () => {
  const actor = { id: 'u1', email: 'a@x.test', role: 'super_admin' } as never;

  function tx(order: object | null, existingEvent = false) {
    return {
      omsOrder: { findUnique: jest.fn().mockResolvedValue(order), update: jest.fn() },
      outboundOrder: { update: jest.fn() },
      omsOrderEvent: {
        findFirst: jest.fn().mockResolvedValue(existingEvent ? { id: 'e1' } : null),
        create: jest.fn(),
      },
      $executeRaw: jest.fn(),
      $queryRaw: jest.fn().mockResolvedValue([]),
      financeMissingValue: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    };
  }
  const order = {
    id: 'o1',
    companyId: 'c1',
    outboundOrderId: 'ob1',
    shippingFee: D('2'),
    clientShippingRateAppliedAt: FIXED,
    clientShippingRateBreakdown: null,
    lines: [{ lineTotal: D('10'), unitPrice: null, requestedQuantity: D('1') }],
  };

  it('raises the fee on the order and the outbound, audits it and records "re-ship fee added"', async () => {
    const t = tx(order);
    const res = await addReshipFeeInTx(t as never, { omsOrderId: 'o1', omsReturnId: 'r1', actor });
    expect(res).toEqual({ added: true, newFee: '4.00' });
    const data = t.omsOrder.update.mock.calls[0][0].data;
    expect(data.shippingFee.toFixed(2)).toBe('4.00');
    // D-146: the subtotal is the products only (10), never products + shipping fee (14).
    expect(data.subtotal.toFixed(2)).toBe('10.00');
    expect(data.clientShippingRateBreakdown.attemptFee).toBe('2.00');
    expect(t.outboundOrder.update).toHaveBeenCalledWith({ where: { id: 'ob1' }, data: { shippingFee: expect.anything() } });
    expect(t.$executeRaw).toHaveBeenCalled();
    const ev = t.omsOrderEvent.create.mock.calls[0][0].data;
    expect(ev.eventType).toBe('return.reship_fee_added');
    expect(ev.payload).toMatchObject({ omsReturnId: 'r1', previousFee: '2.00', newFee: '4.00' });
  });

  it('the same rollback never adds the fee twice', async () => {
    const t = tx(order, true);
    expect(await addReshipFeeInTx(t as never, { omsOrderId: 'o1', omsReturnId: 'r1', actor })).toEqual({ added: false });
    expect(t.omsOrder.update).not.toHaveBeenCalled();
  });

  it('a fee that is not fixed changes nothing and says why in the order history', async () => {
    const t = tx({ ...order, clientShippingRateAppliedAt: null });
    expect(await addReshipFeeInTx(t as never, { omsOrderId: 'o1', omsReturnId: 'r1', actor })).toEqual({ added: false });
    expect(t.omsOrder.update).not.toHaveBeenCalled();
    expect(t.omsOrderEvent.create.mock.calls[0][0].data).toMatchObject({
      eventType: 'return.reship_fee_skipped',
      payload: { reason: 'fee_not_fixed' },
    });
  });
});

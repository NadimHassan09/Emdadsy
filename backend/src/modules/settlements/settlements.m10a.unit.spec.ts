import { NotFoundException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import {
  assertLegacyFinanceWritable,
  assertSettlementsEnabled,
  settlementsEnabled,
  SettlementsEnabledGuard,
} from '../../common/finance/go-live-switch';
import { InvalidStateException } from '../../common/errors/domain-exceptions';
import { clientLineView, clientSettlementView } from './client-settlements.controller';
import { NoEligibilitySource } from './eligibility-source';
import {
  canMove,
  isClientVisible,
  isEditable,
  lineAmounts,
  presentNet,
  reasonRequired,
  settlementNumber,
  settlementTotals,
  validReason,
  whoOwes,
} from './settlement-rules';
import { assertCodMayBeCorrected, assertCodMayLeaveAvailable } from './settlement-cod';
import { mapDbError, SettlementsService } from './settlements.service';

const D = (v: string | number) => new Prisma.Decimal(v);

async function withSwitch(value: string | undefined, fn: () => void | Promise<void>): Promise<void> {
  const before = process.env.FINANCE_SETTLEMENTS_ENABLED;
  if (value === undefined) delete process.env.FINANCE_SETTLEMENTS_ENABLED;
  else process.env.FINANCE_SETTLEMENTS_ENABLED = value;
  try {
    await fn();
  } finally {
    if (before === undefined) delete process.env.FINANCE_SETTLEMENTS_ENABLED;
    else process.env.FINANCE_SETTLEMENTS_ENABLED = before;
  }
}

describe('FIN-0212 go-live switch', () => {
  it('FIN-0212 the switch is off unless set to true/1/yes/on', () => {
    expect(settlementsEnabled({})).toBe(false);
    expect(settlementsEnabled({ FINANCE_SETTLEMENTS_ENABLED: 'false' })).toBe(false);
    expect(settlementsEnabled({ FINANCE_SETTLEMENTS_ENABLED: '' })).toBe(false);
    for (const v of ['true', 'TRUE', '1', 'yes', ' on ']) {
      expect(settlementsEnabled({ FINANCE_SETTLEMENTS_ENABLED: v })).toBe(true);
    }
  });

  it('FIN-0212 off: settlement routes answer 404 and old finance writes stay allowed', () =>
    withSwitch(undefined, () => {
      expect(() => assertSettlementsEnabled()).toThrow(NotFoundException);
      expect(() => new SettlementsEnabledGuard().canActivate()).toThrow(NotFoundException);
      expect(() => assertLegacyFinanceWritable()).not.toThrow();
    }));

  it('FIN-0212 on: settlement routes open and old finance writes are refused (for M13)', () =>
    withSwitch('true', () => {
      expect(() => assertSettlementsEnabled()).not.toThrow();
      expect(new SettlementsEnabledGuard().canActivate()).toBe(true);
      expect(() => assertLegacyFinanceWritable()).toThrow(ForbiddenException);
    }));

  it('FIN-0212 off: the service refuses before touching the database', async () => {
    const prisma = { $transaction: jest.fn() } as never;
    const access = { validateResourceOwnership: jest.fn() } as never;
    const svc = new SettlementsService(prisma, access);
    const user = { id: 'u', role: 'super_admin', companyId: null, tenantScope: 'all', authorizedCompanyIds: [] } as never;
    await withSwitch('0', async () => {
      await expect(svc.list(user, {})).rejects.toBeInstanceOf(NotFoundException);
      await expect(svc.createDraft(user, { companyId: 'c' })).rejects.toBeInstanceOf(NotFoundException);
      await expect(svc.issue(user, 'x')).rejects.toBeInstanceOf(NotFoundException);
    });
    expect((prisma as unknown as { $transaction: jest.Mock }).$transaction).not.toHaveBeenCalled();
  });
});

describe('FIN-0097 net and sign convention', () => {
  it('FIN-0097 the worked example: 10 x $10 COD less 10+10+30+10 charges = +$40 to the client', () => {
    const lines = Array.from({ length: 10 }, () => lineAmounts({ codAmount: 10, fulfillmentFee: 1, shippingFee: 3, codFee: 1 }));
    const sub = lineAmounts({ subscriptionFee: 10 });
    const totals = settlementTotals([...lines, sub]);
    expect(totals.codTotal.toFixed(2)).toBe('100.00');
    expect(totals.chargesTotal.toFixed(2)).toBe('60.00');
    expect(totals.net.toFixed(2)).toBe('40.00');
    expect(presentNet(totals.net, 'client').toFixed(2)).toBe('40.00');
    expect(presentNet(totals.net, 'admin').toFixed(2)).toBe('-40.00');
    expect(whoOwes(totals.net)).toBe('emdad_owes_client');
  });

  it('FIN-0097 everything returned: no COD, only charges, so the client owes Emdad', () => {
    const totals = settlementTotals([
      lineAmounts({ codAmount: 0, fulfillmentFee: 2, shippingFee: 3 }),
      lineAmounts({ subscriptionFee: 10 }),
    ]);
    expect(totals.net.toFixed(2)).toBe('-15.00');
    expect(presentNet(totals.net, 'admin').toFixed(2)).toBe('15.00');
    expect(whoOwes(totals.net)).toBe('client_owes_emdad');
  });

  it('FIN-0097 adjustments add with their sign; removed lines do not count; zero is even', () => {
    const t = settlementTotals([
      { ...lineAmounts({ adjustment: 5 }) },
      { ...lineAmounts({ adjustment: -5 }) },
      { ...lineAmounts({ codAmount: 99 }), removedAt: new Date() },
    ]);
    expect(t.adjustmentsTotal.toFixed(2)).toBe('0.00');
    expect(t.net.toFixed(2)).toBe('0.00');
    expect(whoOwes(t.net)).toBe('even');
    expect(presentNet(0, 'admin').toFixed(2)).toBe('0.00');
  });

  it('FIN-0097 each line is rounded half-up to cents before it is summed', () => {
    const a = lineAmounts({ codAmount: '10.005', shippingFee: '0.004' });
    expect(a.codAmount.toFixed(2)).toBe('10.01');
    expect(a.shippingFee.toFixed(2)).toBe('0.00');
    expect(a.net.toFixed(2)).toBe('10.01');
  });
});

describe('FIN-0098 lifecycle', () => {
  it('FIN-0098 only Draft -> Issued -> Settled, and Draft/Issued -> Cancelled', () => {
    expect(canMove('draft', 'issued')).toBe(true);
    expect(canMove('issued', 'settled')).toBe(true);
    expect(canMove('draft', 'cancelled')).toBe(true);
    expect(canMove('issued', 'cancelled')).toBe(true);
    expect(canMove('draft', 'settled')).toBe(false);
    expect(canMove('issued', 'draft')).toBe(false);
    for (const to of ['draft', 'issued', 'settled', 'cancelled'] as const) {
      expect(canMove('settled', to)).toBe(false);
      expect(canMove('cancelled', to)).toBe(false);
    }
  });

  it('FIN-0101 a Settled settlement can never be undone or reopened', () => {
    for (const to of ['draft', 'issued', 'cancelled'] as const) expect(canMove('settled', to)).toBe(false);
    expect(isEditable('settled')).toBe(false);
  });

  it('FIN-0103 no carried-forward amounts: a settlement total is the sum of its own lines only', () => {
    const previous = settlementTotals([lineAmounts({ codAmount: 0, fulfillmentFee: 25 })]);
    expect(previous.net.toFixed(2)).toBe('-25.00');
    const next = settlementTotals([lineAmounts({ codAmount: 10, codFee: 1 })]);
    expect(next.net.toFixed(2)).toBe('9.00');
  });

  it('FIN-0098 only Draft and Issued are editable; Issued edits need a reason', () => {
    expect(isEditable('draft')).toBe(true);
    expect(isEditable('issued')).toBe(true);
    expect(isEditable('settled')).toBe(false);
    expect(isEditable('cancelled')).toBe(false);
    expect(reasonRequired('draft')).toBe(false);
    expect(reasonRequired('issued')).toBe(true);
    expect(validReason('  ab ')).toBeNull();
    expect(validReason(' abc ')).toBe('abc');
  });

  it('FIN-0098 the client never sees a Draft', () => {
    expect(isClientVisible({ status: 'draft' })).toBe(false);
    expect(isClientVisible({ status: 'issued' })).toBe(true);
    expect(isClientVisible({ status: 'settled' })).toBe(true);
    expect(isClientVisible({ status: 'cancelled', issuedAt: null })).toBe(false);
    expect(isClientVisible({ status: 'cancelled', issuedAt: new Date() })).toBe(true);
  });

  it('FIN-0092 settlement numbers read STL-YYYY-00001', () => {
    expect(settlementNumber(2027, 1)).toBe('STL-2027-00001');
    expect(settlementNumber(2027, BigInt(123456))).toBe('STL-2027-123456');
  });
});

describe('FIN-0106 and Q-04 COD hooks', () => {
  const txWith = (settlement: { id: string; number: string; status: string } | null) =>
    ({ settlementLine: { findFirst: jest.fn().mockResolvedValue(settlement ? { settlement } : null) } }) as never;

  it('FIN-0106 Available -> Pending is refused while the COD is on a Draft or Issued settlement', async () => {
    await expect(assertCodMayLeaveAvailable(txWith(null), 'c')).resolves.toBeUndefined();
    await expect(assertCodMayLeaveAvailable(txWith({ id: 's', number: 'STL-2027-00001', status: 'draft' }), 'c')).rejects.toThrow(
      /STL-2027-00001/,
    );
    await expect(
      assertCodMayLeaveAvailable(txWith({ id: 's', number: 'STL-2027-00002', status: 'issued' }), 'c'),
    ).rejects.toBeInstanceOf(InvalidStateException);
  });

  it('FIN-0104 a COD correction is refused only while on an Issued settlement (Q-04)', async () => {
    await expect(assertCodMayBeCorrected(txWith(null), 'c')).resolves.toBeUndefined();
    await expect(assertCodMayBeCorrected(txWith({ id: 's', number: 'STL-2027-00001', status: 'draft' }), 'c')).resolves.toBeUndefined();
    await expect(assertCodMayBeCorrected(txWith({ id: 's', number: 'STL-2027-00003', status: 'issued' }), 'c')).rejects.toThrow(
      /STL-2027-00003/,
    );
  });
});

describe('FIN-0093 and FIN-0098 database refusals become clear answers', () => {
  it('FIN-0093 a second active line for the same item is a 409', () => {
    const err = new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' });
    expect((mapDbError(err) as Error).message).toMatch(/already on another settlement/);
  });

  it('FIN-0098 a trigger refusal is a 409 with its message', () => {
    const err = new Error('raise: A settled settlement cannot change.');
    const mapped = mapDbError(err);
    expect(mapped).toBeInstanceOf(InvalidStateException);
    expect((mapped as Error).message).toBe('A settled settlement cannot change.');
    const other = new Error('something else');
    expect(mapDbError(other)).toBe(other);
  });
});

describe('FIN-0092 part B boundary and client view', () => {
  it('FIN-0094 until part B the eligibility source offers nothing', async () => {
    const src = new NoEligibilitySource();
    await expect(src.list()).resolves.toEqual([]);
    await expect(src.resolve()).resolves.toBeNull();
  });

  it('FIN-0092 the client view never carries the carrier cost, rule snapshot or staff ids', () => {
    const line = {
      id: 'l', settlementId: 's', companyId: 'c', lineType: 'oms_order', sourceType: 'oms_order', sourceId: 'o',
      codRecordId: 'cod', description: 'Order', occurredAt: new Date(), codAmount: D(10), fulfillmentFee: D(1),
      shippingFee: D(3), codFee: D(1), subscriptionFee: D(0), adjustment: D(0), carrierCost: D(2), net: D(5),
      ruleSnapshot: { rate: 1 }, reason: null, correctsLineId: null, shippingFeeEdited: false, sourceChangedAt: null,
      sourceChange: null, createdBy: 'staff', createdAt: new Date(), removedAt: null, removedBy: null, removeReason: null,
    } as never;
    const v = clientLineView(line) as Record<string, unknown>;
    for (const k of ['carrierCost', 'ruleSnapshot', 'createdBy', 'removedBy', 'codRecordId', 'settlementId', 'companyId']) {
      expect(v).not.toHaveProperty(k);
    }
    const s = clientSettlementView({
      id: 's', number: 'STL-2027-00001', status: 'issued', periodFrom: null, periodTo: null, issuedAt: new Date(),
      settledAt: null, cancelledAt: null, cancelReason: null, paymentReference: null, codTotal: D(100),
      chargesTotal: D(60), adjustmentsTotal: D(0), net: D(40),
    });
    expect(s.net).toBe('40.00');
    expect(s.whoOwes).toBe('emdad_owes_client');
  });
});

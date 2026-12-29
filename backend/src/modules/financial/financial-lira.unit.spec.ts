/** D-179 (task B9, row 8): the retired dollar accounts never take a lira COD, also when they are switched on again. */
import { Prisma } from '@prisma/client';

import { FinancialAccountsService } from './financial-accounts.service';
import { FinancialCodService } from './financial-cod.service';

const D = (v: number) => new Prisma.Decimal(v);
const cod = (id: string, currency: string, amount: number) => ({ id, currency, originalAmount: D(amount), status: 'pending', accountAmount: null, adjustments: [], omsOrder: { orderNumber: id }, creditedToAccountAt: null, accountFxRate: null });

describe('D-179 lira and the retired accounts', () => {
  it('the repair of the accounts leaves a lira COD out: no dollar amount, and no reason to stop', async () => {
    const updates: Array<{ where: { id: string } }> = [];
    const account = { companyId: 'c1', company: { id: 'c1', name: 'Shop' }, pendingBalance: D(0), currentBalance: D(0) };
    const prisma = {
      shippingFxSettings: { findFirst: jest.fn().mockResolvedValue(null), findUnique: jest.fn().mockResolvedValue(null) },
      clientFinancialAccount: { findMany: jest.fn().mockResolvedValue([account]), update: jest.fn() },
      codRecord: { findMany: jest.fn(async (q) => [cod('lira', 'SYP_NEW', 3000), cod('dollars', 'USD', 45)].filter((r) => r.currency !== q.where.currency?.not)), update: jest.fn((a) => updates.push(a)) },
      financialTransaction: { groupBy: jest.fn().mockResolvedValue([]) },
      $transaction: (fn: (tx: unknown) => unknown) => fn(prisma),
    };
    const { accounts } = await new FinancialAccountsService(prisma as never).reconcileAccounts(false);
    expect(updates.map((u) => u.where.id)).toEqual(['dollars']);
    expect(accounts).toEqual([expect.objectContaining({ pendingAfter: '45.0000', recordsToBackfill: 1, recordsWithoutRate: 0 })]);
  });

  it('a lira COD is refused as a credit on the account, also with an exchange rate', async () => {
    const post = jest.fn();
    const tx = { codRecord: { findUnique: jest.fn().mockResolvedValue({ ...cod('lira', 'SYP_NEW', 3000), accountFxRate: D(14000) }), update: jest.fn() } };
    const svc = Object.assign(Object.create(FinancialCodService.prototype), { transactions: { postTransaction: post } }) as FinancialCodService;
    await expect(svc.creditCodToAccount('lira', 'u1', tx as never)).rejects.toThrow(/settlement/i);
    expect(post).not.toHaveBeenCalled();
    expect(tx.codRecord.update).not.toHaveBeenCalled();
  });

  it('the confirmations refuse a lira COD before anything is saved', async () => {
    const update = jest.fn();
    const prisma = { codRecord: { findUnique: jest.fn().mockResolvedValue({ ...cod('lira', 'SYP_NEW', 3000), carrierCollectedAt: null, carrierRemittedAt: null }), update } };
    const svc = Object.assign(Object.create(FinancialCodService.prototype), { prisma, policies: { getCodEligibility: async () => 'on_remittance' } }) as FinancialCodService;
    await expect(svc.confirmCarrierCollection('lira', { id: 'u1' } as never)).rejects.toThrow(/settlement/i);
    await expect(svc.confirmCarrierRemittance('lira', { id: 'u1' } as never)).rejects.toThrow(/settlement/i);
    expect(update).not.toHaveBeenCalled();
  });

  it('the old COD list has no dollar value for a lira COD: a shop could read the exchange rate from it', async () => {
    const prisma = {
      codRecord: { count: jest.fn().mockResolvedValue(1), findMany: jest.fn().mockResolvedValue([{ ...cod('lira', 'SYP_NEW', 3000), accountFxRate: D(14000) }]) },
    };
    const svc = Object.assign(Object.create(FinancialCodService.prototype), { prisma }) as FinancialCodService;
    const { items } = await svc.listCodFinancial({}, { companyId: 'c1' });
    expect(items[0]).toMatchObject({ currency: 'SYP_NEW', amountUsd: null, currentAmountUsd: null });
  });
});

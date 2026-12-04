/** Milestone 13 (D-001, D-120): with the settlements switch on, the old money paths write nothing. */
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

import { BillingAccessService } from '../../modules/billing/billing-access.service';
import { BillingInvoiceCalculationService } from '../../modules/billing/billing-invoice-calculation.service';
import { BillingInvoiceOverdueProcessorService } from '../../modules/billing/billing-invoice-overdue-processor.service';
import { FinancialAccountsService } from '../../modules/financial/financial-accounts.service';
import { FinancialTransactionsService } from '../../modules/financial/financial-transactions.service';

type Case = { name: string; run: () => Promise<void> };

export function m13Cases(prisma: PrismaClient): Case[] {
  async function switched<T>(value: 'true' | 'false', fn: () => Promise<T>): Promise<T> {
    const before = process.env.FINANCE_SETTLEMENTS_ENABLED;
    process.env.FINANCE_SETTLEMENTS_ENABLED = value;
    try {
      return await fn();
    } finally {
      if (before === undefined) delete process.env.FINANCE_SETTLEMENTS_ENABLED;
      else process.env.FINANCE_SETTLEMENTS_ENABLED = before;
    }
  }

  async function company(fn: (companyId: string) => Promise<void>) {
    const tag = randomUUID().slice(0, 8);
    const c = await prisma.company.create({
      data: { name: `Finance M13 ${tag}`, contactEmail: `m13-${tag}@emdad.example`, country: 'Syria', city: 'Damascus' } as never,
      select: { id: true },
    });
    try {
      await fn(c.id);
    } finally {
      await prisma.billingPlan.updateMany({ where: { companyId: c.id }, data: { active: false } });
      await prisma.company.update({ where: { id: c.id }, data: { status: 'archived' } });
    }
  }

  const accounts = new FinancialAccountsService(prisma as never);

  return [
    {
      name: 'FIN-0171 after go-live no trigger or cron creates, changes or overdues an invoice',
      run: () =>
        company(async (companyId) => {
          const calc = new BillingInvoiceCalculationService(prisma as never, null as never);
          const overdue = new BillingInvoiceOverdueProcessorService(prisma as never, null as never, null as never, null as never);
          const before = await prisma.invoice.count();
          await switched('true', async () => {
            assert.equal(await calc.recalculateForCompany(companyId, 'manual_preview'), null);
            assert.equal(await overdue.processOverdueInvoices(), 0);
          });
          assert.equal(await prisma.invoice.count(), before);
        }),
    },
    {
      name: 'FIN-0173 FIN-0175 after go-live reading a ledger creates none and no balance or transaction is written',
      run: () =>
        company(async (companyId) => {
          await switched('true', async () => {
            const read = await accounts.getAccount(companyId);
            assert.equal(Number(read.currentBalance), 0);
            const refused = (e: { getStatus?: () => number }) => e.getStatus?.() === 403;
            await assert.rejects(accounts.updateBalances(companyId, { currentDelta: 5 }), refused);
            const txns = new FinancialTransactionsService(prisma as never, accounts);
            await assert.rejects(txns.postTransaction({ companyId, amount: 1 } as never), refused);
          });
          assert.equal(await prisma.clientFinancialAccount.count({ where: { companyId } }), 0);
          assert.equal(await prisma.financialTransaction.count({ where: { companyId } }), 0);
        }),
    },
    {
      name: 'FIN-0069 after go-live the gate is the active plan; the old ledger account decides nothing',
      run: () =>
        company(async (companyId) => {
          const access = new BillingAccessService(prisma as never);
          const before = await prisma.financialPolicy.findUnique({ where: { key: 'cutover_active' } });
          await prisma.billingPlan.create({ data: { companyId, cycleLengthDays: 30, active: true } as never });
          await switched('false', () => accounts.ensureAccount(companyId));
          await prisma.clientFinancialAccount.update({ where: { companyId }, data: { status: 'frozen' } });
          await prisma.financialPolicy.upsert({
            where: { key: 'cutover_active' },
            create: { key: 'cutover_active', value: 'true' } as never,
            update: { value: 'true' },
          });
          try {
            await switched('false', async () => assert.equal((await access.getOperationalAccess(companyId)).operationalAllowed, false));
            await switched('true', async () => assert.equal((await access.getOperationalAccess(companyId)).operationalAllowed, true));
          } finally {
            if (before) await prisma.financialPolicy.update({ where: { key: 'cutover_active' }, data: { value: before.value } });
            else await prisma.financialPolicy.delete({ where: { key: 'cutover_active' } });
            await prisma.clientFinancialAccount.deleteMany({ where: { companyId } });
          }
        }),
    },
  ];
}

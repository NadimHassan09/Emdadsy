import { RequestMethod } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';

import { BillingController } from '../../modules/billing/billing.controller';
import { ClientFinancialController } from '../../modules/financial/client-financial.controller';
import { FinancialController } from '../../modules/financial/financial.controller';
import { LegacyFinanceWriteGuard, assertLegacyFinanceWritable, legacyLedgerLive } from './go-live-switch';

/** Every write route of a controller as "VERB path", split by whether the go-live gate is on it. */
function writes(controller: { prototype: object }) {
  const retired: string[] = [];
  const open: string[] = [];
  for (const name of Object.getOwnPropertyNames(controller.prototype)) {
    const fn = (controller.prototype as Record<string, unknown>)[name] as object;
    if (typeof fn !== 'function') continue;
    const method = Reflect.getMetadata(METHOD_METADATA, fn) as RequestMethod | undefined;
    if (method === undefined || method === RequestMethod.GET) continue;
    const route = `${RequestMethod[method]} ${Reflect.getMetadata(PATH_METADATA, fn)}`;
    const guards = (Reflect.getMetadata(GUARDS_METADATA, fn) ?? []) as unknown[];
    (guards.includes(LegacyFinanceWriteGuard) ? retired : open).push(route);
  }
  return { retired: retired.sort(), open: open.sort() };
}

describe('Milestone 13 retirement gate (D-120)', () => {
  const before = process.env.FINANCE_SETTLEMENTS_ENABLED;
  afterEach(() => {
    if (before === undefined) delete process.env.FINANCE_SETTLEMENTS_ENABLED;
    else process.env.FINANCE_SETTLEMENTS_ENABLED = before;
  });

  it('FIN-0212 on by default the old writes are refused; the kill switch restores them', () => {
    delete process.env.FINANCE_SETTLEMENTS_ENABLED;
    expect(legacyLedgerLive()).toBe(false);
    expect(() => assertLegacyFinanceWritable()).toThrow(/replaced by settlements/);
    process.env.FINANCE_SETTLEMENTS_ENABLED = 'false';
    expect(legacyLedgerLive()).toBe(true);
    expect(() => new LegacyFinanceWriteGuard().canActivate()).not.toThrow();
  });

  it('FIN-0171 FIN-0172 every invoice and order-charge write is retired; plans and cycles stay', () => {
    const w = writes(BillingController);
    expect(w.retired.filter((r) => /invoices|order-charges|charge-rules/.test(r))).toHaveLength(16);
    expect(w.open.filter((r) => /invoices|order-charges|charge-rules/.test(r))).toEqual([]);
    expect(w.open).toContain('POST plans');
  });

  it('FIN-0173 FIN-0174 every ledger and payout write is retired; carrier costs stay', () => {
    const admin = writes(FinancialController);
    expect(admin.retired).toHaveLength(8);
    expect(admin.open).toEqual(['POST carrier-costs/:id/mark-paid']);
    expect(writes(ClientFinancialController).retired).toEqual(['POST payouts/request']);
  });
});

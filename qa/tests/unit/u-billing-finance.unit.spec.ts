import { test, expect } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Prisma } from '../../../backend/node_modules/@prisma/client';
import { computeFulfillmentFee, computeStorageFee, inclusiveDays, settlementStatement, roundMoney } from '../../../backend/src/modules/billing/on-demand/billing-fulfillment-pricing.util';
import { computeInvoiceTotals, sumLineTotals } from '../../../backend/src/modules/billing/billing-totals.util';
import { computeProductVolumeCbm } from '../../../backend/src/modules/products/product-volume.util';
import { BillingAutomationService } from '../../../backend/src/modules/billing/billing-automation.service';
import { BillingOnDemandService } from '../../../backend/src/modules/billing/on-demand/billing-on-demand.service';
import { BillingInvoicesService } from '../../../backend/src/modules/billing/billing-invoices.service';
import { BillingAccessService, BILLING_BLOCKED_STATUSES, WAREHOUSE_ALLOCATABLE_CAPACITY_RATIO } from '../../../backend/src/modules/billing/billing-access.service';
import { FinancialCodService } from '../../../backend/src/modules/financial/financial-cod.service';
import { FinancialPayoutsService } from '../../../backend/src/modules/financial/financial-payouts.service';
import { FinancialPoliciesService } from '../../../backend/src/modules/financial/financial-policies.service';
import { FinancialTransactionsService } from '../../../backend/src/modules/financial/financial-transactions.service';
import { FinancialFloatReconciliationService } from '../../../backend/src/modules/financial/financial-float-reconciliation.service';
import { note } from '../../lib/tags';

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const SRC = path.resolve(__dirname, '../../../backend/src');
const read = (rel: string) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const rule = (over: any = {}) => ({ enabled: true, baseFee: 2, includedLines: 1, extraLineFee: 0.5, includedWeightKg: 1, extraKgFee: 0.25, ...over });

test.describe('UT billing (2.5)', () => {
  test('[UT-BIL-001] fulfillment fee = base + extra lines + extra kg, 2 dp HALF_UP, never negative @blocking @P0', () => {
    note('C: billing-fulfillment-pricing.util.computeFulfillmentFee', 'base 2.00 + (lines-1)*0.50 + max(0,kg-1)*0.25; exact decimals', ['A-18 rounding half-up']);
    expect(computeFulfillmentFee(rule(), { linesCount: 1, weightKg: 1 }).toFixed(2)).toBe('2.00');
    expect(computeFulfillmentFee(rule(), { linesCount: 3, weightKg: 1 }).toFixed(2)).toBe('3.00');
    expect(computeFulfillmentFee(rule(), { linesCount: 3, weightKg: 3.5 }).toFixed(2)).toBe('3.63'); // 2+1+0.625 -> 3.625 -> 3.63
    expect(computeFulfillmentFee(rule(), { linesCount: 0, weightKg: 0 }).toFixed(2)).toBe('2.00');
    expect(computeFulfillmentFee(rule({ baseFee: -5 }), { linesCount: 1, weightKg: 1 }).toFixed(2)).toBe('0.00');
    expect(roundMoney(D('0.005')).toFixed(2)).toBe('0.01');
    expect(computeStorageFee({ enabled: true, baseFee: 30 }, 10).toFixed(2)).toBe('10.00');
  });

  test('[UT-BIL-002] on-demand period: inclusive day count, orders already invoiced skipped; Asia/Damascus bounds @nonblocking @P1', () => {
    note('C: inclusiveDays + billing-on-demand.service; plan: bounds 00:00-23:59 Asia/Damascus', 'inclusive day count; billedSet excludes already-charged orders; day bounds interpreted in Asia/Damascus', ['code parses dates as UTC midnight (billing-on-demand.service.ts)']);
    expect(inclusiveDays(new Date('2026-11-01T00:00:00Z'), new Date('2026-11-01T00:00:00Z'))).toBe(1);
    expect(inclusiveDays(new Date('2026-11-01T00:00:00Z'), new Date('2026-11-30T00:00:00Z'))).toBe(30);
    const src = read('modules/billing/on-demand/billing-on-demand.service.ts');
    expect(src).toMatch(/billedSet/);
    expect(src).toMatch(/active: true, charged: true/);
    expect.soft(/Damascus/.test(src), 'period bounds must be Asia/Damascus (found UTC-only parsing)').toBe(true);
  });

  test('[UT-BIL-003] outbound linked to an OMS order is not billed twice @blocking @P0', async () => {
    note('C: billing-on-demand.service.outboundItems', 'outbound query filters omsOrder: { is: null } so OMS-linked outbound is billed only through the OMS order');
    let where: any;
    const prisma: any = { outboundOrder: { findMany: async (a: any) => { where = a.where; return []; } }, invoiceOrderItem: { findMany: async () => [] } };
    const svc: any = Object.create(BillingOnDemandService.prototype);
    svc.prisma = prisma;
    const rules = new Map<any, any>();
    svc.rule = () => rule();
    await svc.outboundItems('c1', new Date('2026-11-01'), new Date('2026-11-30'), rules);
    expect(where.omsOrder).toEqual({ is: null });
    expect(where.companyId).toBe('c1');
  });

  test('[UT-BIL-004] storage CBM = sum(qty x LxWxH/1e6); missing dims -> 0 + warning; $10 default rate @blocking @P0', async () => {
    note('C: billing-automation.service.storageUsage + product-volume.util', 'exact decimal CBM, warning on missing dimensions, default rate USD 10/m3, qty 0 skipped by SQL');
    expect(computeProductVolumeCbm(100, 100, 100).toString()).toBe('1');
    expect(computeProductVolumeCbm(100, 50, 40).toString()).toBe('0.2');
    expect(computeProductVolumeCbm(null, 50, 50).toString()).toBe('0');
    expect(computeProductVolumeCbm(0, 50, 50).toString()).toBe('0');
    const rows = [
      { product_id: 'p1', sku: 'QA-A', name: 'A', qty: '5', length_cm: '100', width_cm: '100', height_cm: '100', volume_cbm: null },
      { product_id: 'p2', sku: 'QA-B', name: 'B', qty: '10', length_cm: null, width_cm: '50', height_cm: '50', volume_cbm: null },
    ];
    const svc = new BillingAutomationService(
      { company: { findUnique: async () => ({ id: 'c', name: 'QA-Co' }) }, $queryRaw: async () => rows, billingChargeRule: { findUnique: async () => null } } as any,
      { assertCompanyAccess: () => undefined } as any, {} as any);
    const r = await svc.storageUsage({} as any, 'c');
    expect(r.totalCbm).toBe(5);
    // FIN-0151 / D-060: volume is informational; the preview carries no rate, amount or invoice line type.
    expect(r).not.toHaveProperty('rateUsd');
    expect(r).not.toHaveProperty('amount');
    expect(r).not.toHaveProperty('chargeLineType');
    expect((r as any).informational).toBe(true);
    expect(r.lines[1].missingDimensions).toBe(true);
    expect(r.lines[1].warning).toMatch(/Missing dimensions/);
    expect(r.lines[1].cbm).toBe(0);
  });

  test('[UT-BIL-005] incentive: 499 no / 500 yes / 501 yes; 20% of fulfilment; negative line; threshold configurable @blocking @P1', async () => {
    note('C: billing-automation.service.incentiveCheck; plan: configurable threshold/pct', 'qualifies at >=500 delivered; discount = -20% of fulfilment total; needMore = 500-count', ['threshold/pct are hard-coded constants in code (plan says configurable)']);
    const run = async (count: number) => new BillingAutomationService(
      { company: { findUnique: async () => ({ id: 'c', name: 'QA-Co' }) }, omsOrder: { count: async () => count } } as any,
      { assertCompanyAccess: () => undefined } as any,
      { getRules: async () => [{ kind: 'oms_order', enabled: true, baseFee: 2, includedLines: 1, extraLineFee: 0, includedWeightKg: 0, extraKgFee: 0 }] } as any)
      .incentiveCheck({} as any, 'c', '2026-11-01', '2026-11-30');
    const a = await run(499); const b = await run(500); const c = await run(501);
    expect(a.qualifies).toBe(false); expect(a.discountAmount).toBe(0); expect(a.needMore).toBe(1);
    expect(b.qualifies).toBe(true); expect(b.fulfillmentTotal).toBe(1000); expect(b.discountAmount).toBe(-200);
    expect(c.qualifies).toBe(true); expect(c.discountAmount).toBe(-200.4);
    expect.soft(/incentive_threshold|incentiveThreshold|incentive.*policy/i.test(read('modules/billing/billing-automation.service.ts')), 'threshold/pct must be configurable').toBe(true);
  });

  test('[UT-BIL-006] charge rules: disabled item charges nothing; per-client optional items respected @blocking @P1', () => {
    note('C: computeFulfillmentFee(enabled=false) + computeStorageFee', 'disabled rule -> 0.00 for fulfilment and storage');
    expect(computeFulfillmentFee(rule({ enabled: false }), { linesCount: 5, weightKg: 9 }).toFixed(2)).toBe('0.00');
    expect(computeStorageFee({ enabled: false, baseFee: 30 }, 30).toFixed(2)).toBe('0.00');
    expect(computeStorageFee({ enabled: true, baseFee: 30 }, 0).toFixed(2)).toBe('0.00');
  });

  test('[UT-BIL-007] invoice lifecycle: only draft is editable/issuable; paid cannot be cancelled; cancel returns balance @blocking @P0', async () => {
    note('C: billing-invoices.service updateStatus/issue/update + billing-on-demand.onInvoiceCancelled', 'draft->unpaid via issue; paid->cancelled rejected; paid->unpaid allowed; cancelled orders freed and deduction returned', ['edit-after-finalise audit log is DB-bound (IT)']);
    const mk = (status: string) => {
      const svc: any = Object.create(BillingInvoicesService.prototype);
      svc.findById = async () => ({ id: 'i', status, companyId: 'c', issuedAt: null });
      svc.prisma = { invoice: { update: async ({ data }: any) => ({ id: 'i', companyId: 'c', ...data }) } };
      svc.emitInvoice = () => undefined; svc.billingAudit = { log: async () => undefined, record: async () => undefined };
      svc.onDemand = { onInvoiceCancelled: async () => undefined };
      return svc as BillingInvoicesService;
    };
    await expect(mk('paid').updateStatus({} as any, 'i', 'cancelled')).rejects.toThrow(/Cannot transition invoice from paid to cancelled/);
    await expect(mk('draft').updateStatus({} as any, 'i', 'paid')).rejects.toThrow(/Cannot transition/);
    await expect(mk('unpaid').issueInvoice({} as any, 'i')).rejects.toThrow(/Only draft invoices can be issued/);
    await expect(mk('unpaid').updateInvoice({} as any, 'i', {} as any)).rejects.toThrow(/Only draft invoices can be edited/);
    const src = read('modules/billing/on-demand/billing-on-demand.service.ts');
    expect(src).toMatch(/gives back any amount that was\s+\/\/ ?deducted|gives back any amount/);
  });

  test('[UT-BIL-008] invoice totals: margin = client total - carrier cost, admin only; client DTO omits both @blocking @P0', async () => {
    note('C: billing-on-demand.service.breakdown + billing-totals.util', 'admin audience gets carrierCostUsd and marginUsd=shippingFee-carrierCost; client audience never has the keys; totals = subtotal-discount+VAT, 2 dp');
    const item = { id: 'it', orderKind: 'oms', orderNumber: 'QA-1', orderStatus: 'delivered', linesCount: 1, weightKg: D(1), charged: true, fulfillmentFee: D(2), shippingFee: D(5), shippingFeeAlreadySettled: false, carrierCostUsd: D(3), orderId: 'o1' };
    const svc: any = Object.create(BillingOnDemandService.prototype);
    svc.prisma = { invoice: { findUnique: async () => ({ id: 'i', companyId: 'c', invoiceNumber: 'INV-1', status: 'unpaid', periodStart: null, periodEnd: null, totalAmount: D(7), orderItems: [item], settledAt: null }) } };
    svc.companyAccess = { assertCompanyAccess: () => undefined };
    svc.ruleMap = async () => new Map(); svc.rule = () => rule();
    const admin = await svc.breakdown({ id: 'u' }, 'i', 'admin');
    const client = await svc.breakdown({ companyId: 'c' }, 'i', 'client');
    const aOrder = admin.sections.find((s: any) => s.kind === 'oms').orders[0];
    const cOrder = client.sections.find((s: any) => s.kind === 'oms').orders[0];
    expect(aOrder.carrierCostUsd).toBe('3.00');
    expect(aOrder.marginUsd).toBe('2.00');
    expect(Object.keys(cOrder)).not.toContain('carrierCostUsd');
    expect(Object.keys(cOrder)).not.toContain('marginUsd');
    expect(JSON.stringify(client)).not.toMatch(/carrierCost|margin/i);
    const t = computeInvoiceTotals({ subtotalAmount: D('100'), discountType: 'percentage' as any, discountValue: D('10'), vatPercentage: D('5') });
    expect(t.discountAmount.toFixed(2)).toBe('10.00'); expect(t.vatAmount.toFixed(2)).toBe('4.50'); expect(t.grandTotal.toFixed(2)).toBe('94.50');
    expect(sumLineTotals([{ totalPrice: D('0.1') }, { totalPrice: D('0.2') }]).toString()).toBe('0.3');
  });

  test('[UT-BIL-009] billing plan DTO validation: prices/volumes >= 0 and cycle >= 1 are declared @blocking @P1', () => {
    note('C: create-billing-plan.dto.ts (class-validator decorators)', 'every fee/volume field has @Min(0); cycle field has @Min(1); DTO classes cannot be imported under Playwright (TC39 decorators clash with class-validator), so declarations are asserted from source', ['runtime 400 on negative values is exercised by the endpoint battery']);
    const src = read('modules/billing/dto/create-billing-plan.dto.ts');
    const fields = [...src.matchAll(/@Min\((\d+)\)\s*\n\s*(\w+)\??:/g)].map((m) => [m[2], Number(m[1])] as const);
    const byName = Object.fromEntries(fields);
    for (const f of ['packagingFee', 'qualityCheckFee', 'reservedVolume', 'reservedWeight', 'excessVolumeFeePerDay', 'excessWeightFeePerDay', 'outboundAdditionalItemFee']) expect(byName[f], f).toBe(0);
    expect(src, 'cycle length @Min(1)').toMatch(/@Min\(1\)/);
    expect(Object.values(byName).every((v) => v >= 0)).toBe(true);
  });

  test('[UT-BIL-010] billing-access: blocked lifecycle statuses restrict; unknown company disallowed; 90% allocation cap @blocking @P1', async () => {
    note('C: billing-access.service.ts', 'restricted/suspended/archived/closed/offboarding/purged -> operationalAllowed false; unknown company -> no_plan; allocatable ratio 0.9');
    expect([...BILLING_BLOCKED_STATUSES].sort()).toEqual(['archived', 'closed', 'offboarding', 'purged', 'restricted', 'suspended']);
    expect(WAREHOUSE_ALLOCATABLE_CAPACITY_RATIO).toBe(0.9);
    const mk = (company: any) => new BillingAccessService({ company: { findUnique: async () => company } } as any);
    for (const status of BILLING_BLOCKED_STATUSES) expect((await mk({ status }).getOperationalAccess('c')).operationalAllowed, status).toBe(false);
    expect(await mk(null).getOperationalAccess('c')).toMatchObject({ operationalAllowed: false, accountStatus: 'no_plan' });
  });
});

test.describe('UT finance (2.5)', () => {
  const policiesWith = (map: Record<string, string>) => new FinancialPoliciesService({ financialPolicy: { findUnique: async ({ where }: any) => (where.key in map ? { value: map[where.key] } : null) } } as any);

  test('[UT-FIN-001] COD policy decides the moment pending -> available (remittance / collection / delivered) @blocking @P0', async () => {
    note('S B15: financial-cod.service + financial-policies.getCodEligibility', 'on_remittance: only remittance credits; on_collection: collection credits; on_delivered: recordPendingCod credits; default on_remittance');
    expect(await policiesWith({}).getCodEligibility()).toBe('on_remittance');
    expect(await policiesWith({ cod_eligibility: 'bogus' }).getCodEligibility()).toBe('on_remittance');
    const run = async (policy: string) => {
      const credits: string[] = [];
      const rec: any = { id: 'r1', omsOrderId: 'o1', notes: null, carrierCollectedAt: null, carrierRemittedAt: null, creditedToAccountAt: null };
      const prisma: any = { codRecord: { findUnique: async () => rec, update: async ({ data }: any) => { Object.assign(rec, data); return rec; } } };
      const svc = new FinancialCodService(prisma, {} as any, policiesWith({ cod_eligibility: policy }), {} as any);
      (svc as any).creditCodToAccount = async (id: string) => { credits.push(id); return rec; };
      await svc.confirmCarrierCollection('r1', { id: 'u' } as any);
      const afterCollection = credits.length;
      await svc.confirmCarrierRemittance('r1', { id: 'u' } as any);
      await svc.recordPendingCod('o1');
      return { afterCollection, total: credits.length };
    };
    expect((await run('on_remittance')).afterCollection).toBe(0);
    expect((await run('on_collection')).afterCollection).toBe(1);
    const delivered = await run('on_delivered');
    expect(delivered.afterCollection).toBe(0);
    expect(delivered.total).toBeGreaterThanOrEqual(1);
  });

  test('[UT-FIN-002] COD: collect twice / remit twice idempotent; remit before collect rejected @blocking @P0', async () => {
    note('S: financial-cod.service', 'second collect/remit returns the existing record without a second update; remit before collect rejected (plan)', ['code credits on remittance even when collection was never confirmed']);
    let updates = 0;
    const rec: any = { id: 'r1', omsOrderId: 'o1', notes: null, carrierCollectedAt: new Date(), carrierRemittedAt: new Date() };
    const svc = new FinancialCodService({ codRecord: { findUnique: async () => rec, update: async () => { updates += 1; return rec; } } } as any, {} as any, policiesWith({}), {} as any);
    await svc.confirmCarrierCollection('r1', { id: 'u' } as any);
    await svc.confirmCarrierRemittance('r1', { id: 'u' } as any);
    expect(updates).toBe(0);
    const fresh: any = { id: 'r2', omsOrderId: 'o2', notes: null, carrierCollectedAt: null, carrierRemittedAt: null };
    const svc2 = new FinancialCodService({ codRecord: { findUnique: async () => fresh, update: async () => fresh } } as any, {} as any, policiesWith({}), {} as any);
    (svc2 as any).creditCodToAccount = async () => fresh;
    const outcome = await svc2.confirmCarrierRemittance('r2', { id: 'u' } as any).then(() => 'accepted', () => 'rejected');
    expect.soft(outcome, 'remittance before collection must be rejected').toBe('rejected');
  });

  test('[UT-FIN-003] account balances: available = current - pending COD - payout locked; USD only @blocking @P0', () => {
    note('C: financial-accounts.service.updateBalances/reconcileAccounts', 'balances move only through deltas; account currency is USD', ['formula invariant over live data is asserted by the money API battery (SYS-*)']);
    const src = read('modules/financial/financial-accounts.service.ts');
    expect(src).toMatch(/availableBalance: \{ increment: aDelta \}/);
    expect(src).toMatch(/payoutLocked: \{ increment: lDelta \}/);
    expect(read('modules/financial/account-currency.ts')).toMatch(/ACCOUNT_CURRENCY = 'USD'/);
    // payout request moves exactly amount from available to locked
    const src2 = read('modules/financial/financial-payouts.service.ts');
    expect(src2).toMatch(/availableDelta: decAmount\.negated\(\),\s*payoutLockedDelta: decAmount/);
  });

  test('[UT-FIN-004] payouts: min 10 USD, cannot exceed available, approve keeps lock, reject unlocks, paid debits once @blocking @P0', async () => {
    note('S: financial-payouts.service + policy minimum_payout_amount=10.00', 'below-min and over-available rejected; reject returns funds; paid posts one debit with idempotency key payout_paid_<id> and releases lock');
    const deltas: any[] = [];
    const posted: any[] = [];
    let status = 'requested';
    const payout: any = { id: 'p1', companyId: 'c', amount: D(25), currency: 'USD', payoutNumber: 'PAY-X', get status() { return status; } };
    const tx: any = { clientPayoutRequest: { findUnique: async () => payout, update: async ({ data }: any) => { status = data.status; return { ...payout, ...data }; }, create: async ({ data }: any) => data } };
    const prisma: any = { $transaction: async (fn: any) => fn(tx) };
    const accounts: any = { ensureAccount: async () => ({ availableBalance: D(30) }), updateBalances: async (_c: string, d: any) => { deltas.push(d); } };
    const policies = policiesWith({});
    const transactions: any = { postTransaction: async (p: any) => { posted.push(p); return { id: 't1' }; } };
    const svc = new FinancialPayoutsService(prisma, accounts, policies, transactions);
    await expect(svc.requestPayout('c', { amount: 9.99 } as any)).rejects.toThrow(/below the minimum/);
    await expect(svc.requestPayout('c', { amount: 31 } as any)).rejects.toThrow(/Insufficient available balance/);
    await svc.requestPayout('c', { amount: 25 } as any);
    expect(deltas[0].availableDelta.toString()).toBe('-25');
    expect(deltas[0].payoutLockedDelta.toString()).toBe('25');
    await svc.reviewPayout('p1', { status: 'rejected' } as any, { id: 'admin' } as any);
    expect(deltas[1].availableDelta.toString()).toBe('25');
    expect(deltas[1].payoutLockedDelta.toString()).toBe('-25');
    status = 'requested';
    await svc.reviewPayout('p1', { status: 'approved' } as any, { id: 'admin' } as any);
    expect(deltas.length).toBe(2); // approve moves no money
    await svc.recordPayoutPaid('p1', { payoutReference: 'R1' } as any, { id: 'admin' } as any);
    expect(posted).toHaveLength(1);
    expect(posted[0].idempotencyKey).toBe('payout_paid_p1');
    expect(posted[0].debitAvailable).toBe(false);
    status = 'paid';
    await expect(svc.recordPayoutPaid('p1', {} as any, { id: 'admin' } as any)).rejects.toThrow(/Cannot record payout as paid/);
    await expect(svc.reviewPayout('p1', { status: 'approved' } as any, { id: 'admin' } as any)).rejects.toThrow(/Only 'requested'/);
  });

  test('[UT-FIN-005] transactions: number format TXN-YYYYMMDD-XXXXXX; append-only API; uniqueness @blocking @P0', () => {
    note('C: financial-transactions.service.generateTransactionNumber', 'matches ^TXN-\\d{8}-[0-9A-F]{6}$; date is today UTC; no update/delete route', ['6 hex chars = 16.7M values per day; collision handling relies on DB unique index']);
    const svc: any = Object.create(FinancialTransactionsService.prototype);
    const seen = new Set<string>();
    for (let i = 0; i < 200; i += 1) {
      const n = svc.generateTransactionNumber();
      expect(n).toMatch(/^TXN-\d{8}-[0-9A-F]{6}$/);
      seen.add(n);
    }
    expect(seen.size).toBe(200);
    expect(svc.generateTransactionNumber().slice(4, 12)).toBe(new Date().toISOString().slice(0, 10).replace(/-/g, ''));
    const ctl = read('modules/financial/financial.controller.ts');
    expect(ctl.match(/@(Put|Patch|Delete)\([^)]*transactions/g) ?? []).toEqual([]);
  });

  test('[UT-FIN-006] shipping-fee recognition: one debit per order (idempotency key); At dispatch vs On delivery timing is applied @nonblocking @P1', async () => {
    note('S: financial-transactions.recordShippingFeeCharge + policy shipping_fee_timing', 'debit posted with key shipping_fee_ord_<id> (idempotent); the policy value must be consumed to choose dispatch vs delivery', ['getShippingFeeTiming() has no caller in backend/src']);
    const posted: any[] = [];
    const svc: any = Object.create(FinancialTransactionsService.prototype);
    svc.prisma = { omsOrder: { findUnique: async () => ({ id: 'o1', orderNumber: 'QA-1', companyId: 'c', shippingFee: D(2.5), currency: 'USD' }) }, shippingFxSettings: { findFirst: async () => null } };
    svc.postTransaction = async (p: any) => { posted.push(p); return { id: 't' }; };
    await svc.recordShippingFeeCharge('o1');
    await svc.recordShippingFeeCharge('o1');
    expect(posted.map((p) => p.idempotencyKey)).toEqual(['shipping_fee_ord_o1', 'shipping_fee_ord_o1']);
    expect(posted[0].amount.toFixed(2)).toBe('2.50');
    expect(posted[0].currency).toBe('USD');
    // the timing policy exists and validates ...
    expect(await policiesWith({ shipping_fee_timing: 'on_delivered' }).getShippingFeeTiming()).toBe('on_delivered');
    // ... but must be consumed somewhere
    const hits: string[] = [];
    const walk = (d: string) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (/\.ts$/.test(f.name) && !/spec|financial-policies/.test(f.name) && /getShippingFeeTiming|shipping_fee_timing/.test(fs.readFileSync(p, 'utf8'))) hits.push(p); } };
    walk(SRC);
    expect.soft(hits, 'shipping_fee_timing policy is never read by the charge flow').not.toEqual([]);
  });

  test('[UT-FIN-007] B12 float: sum of non-final carrier costs per currency; alert at/above limit @blocking @P1', async () => {
    note('S B12: financial-float-reconciliation.getInTransitFloat', 'per-currency totals; alert only when USD total >= limit (5000 default in plan); SYP shipments are not converted into the USD alert', ['limit is a caller parameter in code; no 5000 default']);
    const shipments = [
      { id: 's1', providerCode: 'SENA_EXPRESS', shippingCost: D(3000), currency: 'USD', createdAt: new Date(), provider: { name: 'Sena' }, outboundOrder: null },
      { id: 's2', providerCode: 'SENA_EXPRESS', shippingCost: D(2000), currency: 'USD', createdAt: new Date(), provider: { name: 'Sena' }, outboundOrder: null },
      { id: 's3', providerCode: 'BABEL_EXPRESS', shippingCost: D(700000), currency: 'SYP', createdAt: new Date(), provider: { name: 'Babel' }, outboundOrder: null },
    ];
    const svc = new FinancialFloatReconciliationService({ carrierShipment: { findMany: async () => shipments } } as any, { isFlagEnabled: async () => true } as any);
    const r: any = await svc.getInTransitFloat({ alertLimitUsd: 5000 });
    expect(r.totalsByCurrency.find((t: any) => t.currency === 'USD')).toMatchObject({ amount: '5000.0000', shipmentCount: 2 });
    expect(r.totalsByCurrency.find((t: any) => t.currency === 'SYP').amount).toBe('700000.0000');
    expect(r.alert?.level).toBe('warning');
    const below: any = await svc.getInTransitFloat({ alertLimitUsd: 5000.01 });
    expect(below.alert).toBeNull();
    const off: any = await new FinancialFloatReconciliationService({} as any, { isFlagEnabled: async () => false } as any).getInTransitFloat();
    expect(off.enabled).toBe(false);
    test.info().annotations.push({ type: 'observation', description: 'float alert compares only the USD bucket; SYP in-transit cost is listed separately and never converted into the alert total' });
  });

  test('[UT-FIN-008] B12 reconciliation buckets: match / amount mismatch / missing in EMDAD / duplicate @blocking @P1', async () => {
    note('S B12: reconcileCarrierStatement', 'four buckets exact; currency mismatch counted as amount_mismatch (no conversion)', ['plan also lists "currency conversion" as a case; code compares same currency only']);
    const ship = (awb: string, cost: number, cur = 'USD') => ({ id: awb, externalAwb: awb, trackingNumber: null, shippingCost: D(cost), currency: cur, outboundOrder: { orderNumber: `O-${awb}` } });
    const prisma: any = { carrierShipment: { findMany: async () => [ship('A1', 5), ship('A2', 5), ship('D1', 5), { ...ship('D1', 5), id: 'd1b' }, ship('C1', 5, 'SYP')], groupBy: async () => [{ externalAwb: 'D1', _count: { _all: 2 } }] } };
    const svc = new FinancialFloatReconciliationService(prisma, { isFlagEnabled: async () => true } as any);
    const r: any = await svc.reconcileCarrierStatement({ rows: [{ awb: 'A1', amount: 5 }, { awb: 'A2', amount: 6 }, { awb: 'M1', amount: 1 }, { awb: 'D1', amount: 5 }, { awb: 'C1', amount: 5, currency: 'USD' }] });
    const by = Object.fromEntries(r.matches.map((m: any) => [m.awb, m.status]));
    expect(by).toEqual({ A1: 'match', A2: 'amount_mismatch', M1: 'missing_in_emdad', D1: 'duplicate_in_emdad', C1: 'amount_mismatch' });
    expect(r.summary).toMatchObject({ match: 1, amountMismatch: 2, missingInEmdad: 1, duplicateInEmdad: 1, dbDuplicateAwbs: 1 });
    const disabled = new FinancialFloatReconciliationService(prisma, { isFlagEnabled: async () => false } as any);
    await expect(disabled.reconcileCarrierStatement({ rows: [] })).rejects.toThrow(/disabled/);
  });

  test('[UT-FIN-009] B12 client shield: client account hides pending/in-transit when shield ON @blocking @P0', () => {
    note('S B12: client-financial.controller.getAccount', 'shield ON -> pendingBalance "0"; default ON', ['controller uses parameter decorators, so asserted at source level; live check is in the money API battery']);
    const src = read('modules/financial/client-financial.controller.ts');
    expect(src).toMatch(/isFlagEnabled\('client_shield_enabled'\)/);
    expect(src).toMatch(/shield \? '0' : acc\.pendingBalance\.toString\(\)/);
    expect(read('modules/financial/financial-policies.service.ts')).toMatch(/client_shield_enabled: \{\s*value: 'true'/);
  });

  test('[UT-FIN-010] B15 prep fee: percent of net COD, bounded 0-100, disabled -> none @blocking @P1', async () => {
    note('S B15: financial-cod.creditCodToAccount + policy validation', 'prep fee = net x pct/100 (4 dp) only when prep_fee_enabled && mode=prep_fee; pct clamped to 0..100; policy rejects >100', ['code charges the fee at credit time (when COD is credited), the plan says while COD is outstanding']);
    const run = async (policy: Record<string, string>, amount = 200) => {
      const posted: any[] = [];
      const rec: any = { id: 'r1', omsOrderId: 'o1', companyId: 'c', originalAmount: D(amount), accountAmount: D(amount), currency: 'USD', adjustments: [], omsOrder: { orderNumber: 'QA-1' }, creditedToAccountAt: null, availableAt: null };
      const tx: any = { codRecord: { findUnique: async () => rec, update: async () => rec } };
      const svc = new FinancialCodService({ shippingFxSettings: { findFirst: async () => null } } as any, { updateBalances: async () => undefined } as any, policiesWith(policy), { postTransaction: async (p: any) => { posted.push(p); return { id: 't' }; } } as any);
      await svc.creditCodToAccount('r1', 'u', tx);
      return posted;
    };
    const none = await run({});
    expect(none).toHaveLength(1);
    const on = await run({ prep_fee_enabled: 'true', liquidity_gap_mode: 'prep_fee', prep_fee_percent: '2.5' });
    expect(on).toHaveLength(2);
    expect(on[1].amount.toString()).toBe('5');
    const clamped = await run({ prep_fee_enabled: 'true', liquidity_gap_mode: 'prep_fee', prep_fee_percent: '250' });
    expect(clamped[1].amount.toString()).toBe('200');
    const zero = await run({ prep_fee_enabled: 'true', liquidity_gap_mode: 'prep_fee', prep_fee_percent: '0' });
    expect(zero).toHaveLength(1);
    await expect(policiesWith({}).updatePolicy('prep_fee_percent', '101')).rejects.toThrow(/between 0 and 100/);
  });

  test('[UT-FIN-011] cutover flag: legacy billing cycle cron is skipped when cutover_active=true @blocking @P0', () => {
    note('S A-07: billing-cycle-processor + financial-policies', 'cutover_active default true; cycle processor returns early before generating invoices/notifications', ['cron behaviour itself needs a scheduler harness; guard asserted at source level']);
    const proc = read('modules/billing/billing-cycle-processor.service.ts');
    expect(proc).toMatch(/key: 'cutover_active'/);
    expect(proc).toMatch(/cutoverPolicy\?\.value === 'true'/);
    expect(read('modules/financial/financial-policies.service.ts')).toMatch(/cutover_active: \{\s*value: 'true'/);
  });

  test('[UT-FIN-012] statements: settlement opening - deducted = closing; remaining due; never negative deduction @blocking @P1', () => {
    note('C: billing-fulfillment-pricing.settlementStatement', 'deducted=min(balance,owed) (>=0); balanceAfter=balance-deducted; remainingDue=owed-deducted; fullySettled when remainingDue<=0');
    const s = settlementStatement({ balance: '100', owed: '40' });
    expect(s.deducted.toFixed(2)).toBe('40.00'); expect(s.balanceAfter.toFixed(2)).toBe('60.00'); expect(s.fullySettled).toBe(true);
    const p = settlementStatement({ balance: '25', owed: '40' });
    expect(p.deducted.toFixed(2)).toBe('25.00'); expect(p.remainingDue.toFixed(2)).toBe('15.00'); expect(p.fullySettled).toBe(false);
    const neg = settlementStatement({ balance: '-10', owed: '40' });
    expect(neg.deducted.toFixed(2)).toBe('0.00'); expect(neg.balanceAfter.toFixed(2)).toBe('-10.00');
    for (const [b, o] of [['13.37', '99.99'], ['500', '0.01']]) { const x = settlementStatement({ balance: b, owed: o }); expect(x.balanceAfter.plus(x.deducted).toFixed(2)).toBe(Prisma.Decimal.max(D(b), x.deducted).toFixed(2)); }
  });
});

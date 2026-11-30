/**
 * Finance & settlements: database integration tests (test-first).
 *
 * Runs against a fresh database built like CI (production schema snapshot + migrations + seed).
 * Starts the real Nest application context, so every service runs with its real dependencies.
 * Each case creates its own company, so cases do not depend on each other.
 *
 * Planned interfaces these tests pin down (ids refer to the approved test list):
 *   SettlementsService            src/modules/settlements/settlements.service.ts
 *     createDraft(user, { companyId, idempotencyKey? }) -> SettlementDetail
 *     get(user, id) / dashboard(user)
 *     excludeLine(user, id, lineId) / addCustomLine(user, id, { title, description?, amount, reason })
 *     editLine(user, id, lineId, { field, amount, reason })
 *     issue(user, id) / cancel(user, id, { reason }) / deleteDraft(user, id)
 *     settle(user, id, { reference, reason, negativeHandling?, idempotencyKey? })
 *     reverse(user, id, { reason }) / waiveSubscription(user, invoiceId, { reason })
 *   ClientSettlementsService      src/modules/settlements/client-settlements.service.ts  list(client) / get(client, id)
 *   runHistoricalFinanceMigration src/modules/settlements/historical-migration.ts
 *   BillingPlanRatesService       src/modules/billing/billing-plan-rates.service.ts  ratesAt(companyId, at)
 *   CarrierCostService            src/modules/shipping/carrier-cost.service.ts  recordQuotedCost / correctManually
 *   New methods on existing services: CodRecordsService.setStatusBulk / correctAmount,
 *     ShippingFeeService.adjustOrderFee / orderFeeHistory / deleteGroup, ClientBillingService.getMyPlan.
 *
 * SettlementDetail: { id, number, status, companyId, lines: Line[], summary, needsAttention: [] }
 * Line: { id, kind, orderId?, orderNumber?, cod, codFee, fulfillmentFee, shippingFee, net, amount?,
 *         flags: string[], referenceSettlementId?, reason? }
 */
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { strict as assert } from 'node:assert';

import { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Prisma, PrismaClient } from '@prisma/client';

import { AppModule } from '../app.module';
import { AuthPrincipal } from '../common/auth/current-user.types';
import { ClientPrincipal } from '../common/auth/client-principal.types';
import { prepareTestAppEnvironment } from '../test-support/test-app-env';
import { feature, method, MissingFeatureError } from '../test-support/feature';
import { BillingAccessService } from '../modules/billing/billing-access.service';
import { BillingCycleProcessorService } from '../modules/billing/billing-cycle-processor.service';
import { BillingInvoiceCalculationService } from '../modules/billing/billing-invoice-calculation.service';
import { BillingPlansService } from '../modules/billing/billing-plans.service';
import { CodRecordsService } from '../modules/cod/cod-records.service';
import { CompaniesService } from '../modules/companies/companies.service';
import { ShippingFeeService } from '../modules/shipping/shipping-fee.service';

// ---------------------------------------------------------------------------------------------
// Setup

let app: INestApplicationContext;
const prisma = new PrismaClient();
const RUN = Date.now().toString(36);
// Relative to today so 'after the cutover' orders are always after it, whatever day the suite runs.
const CUTOVER = new Date(Date.now() - 10 * 86_400_000);
const AFTER = new Date(Date.now() - 2 * 86_400_000);
const BEFORE = new Date(CUTOVER.getTime() - 30 * 86_400_000);

process.env.FINANCE_CUTOVER_AT = CUTOVER.toISOString();

let superAdmin: AuthPrincipal;
let finance: AuthPrincipal;
let operator: AuthPrincipal;
let whManager: AuthPrincipal;

async function internalUser(role: AuthPrincipal['role']): Promise<AuthPrincipal> {
  const email = `fin-it-${role}-${RUN}@emdad.example`;
  const u = await prisma.user.create({
    data: { email, passwordHash: 'x', fullName: `IT ${role}`, role: role as never },
  });
  return { id: u.id, companyId: null, role, email, tenantScope: 'all', authorizedCompanyIds: [] };
}

function svc<T = any>(modulePath: string, className: string): T {
  const mod = feature<any>(modulePath, className);
  return app.get(mod[className]);
}
const settlements = () => svc('modules/settlements/settlements.service', 'SettlementsService');
const clientSettlements = () => svc('modules/settlements/client-settlements.service', 'ClientSettlementsService');

async function rejects(p: Promise<unknown> | (() => Promise<unknown>), pattern?: RegExp, label = 'must be rejected') {
  let failed = false;
  try {
    await (typeof p === 'function' ? p() : p);
  } catch (err) {
    if (err instanceof MissingFeatureError) throw err;
    failed = true;
    if (pattern) {
      const msg = `${(err as Error).message} ${JSON.stringify((err as { response?: unknown }).response ?? '')}`;
      assert.match(msg, pattern, `${label}: wrong error "${msg}"`);
    }
  }
  assert.ok(failed, label);
}

const money = (v: unknown) => new Prisma.Decimal(String(v ?? 0)).toFixed(2);

// ---------------------------------------------------------------------------------------------
// Fixtures (direct inserts; triggers fill order numbers)

type Co = { id: string; planId: string; cycleId: string; productId: string; client: ClientPrincipal };

async function company(opts: {
  omsFee?: string;
  codPct?: string;
  inboundFee?: string;
  outboundFee?: string;
  subscription?: string;
  active?: boolean;
  cycleDays?: number;
} = {}): Promise<Co> {
  const tag = `${RUN}-${randomUUID().slice(0, 6)}`;
  const c = await prisma.company.create({ data: { name: `Fin IT ${tag}`, contactEmail: `fin-${tag}@example.test` } });
  const planData: Record<string, unknown> = {
    companyId: c.id,
    active: opts.active ?? true,
    cycleLengthDays: opts.cycleDays ?? 30,
    fixedSubscriptionFee: opts.subscription ?? '0',
    inboundOrderFee: opts.inboundFee ?? '2',
    outboundOrderFee: opts.outboundFee ?? '1.5',
    outboundBaseFee: opts.outboundFee ?? '1.5',
  };
  // New plan fields are written with raw SQL after creation so the fixture works before and after the change.
  const plan = await prisma.billingPlan.create({ data: planData as never });
  try {
    await prisma.$executeRawUnsafe(
      `UPDATE billing_plans SET oms_order_fee = $1::numeric, cod_fee_percent = $2::numeric WHERE id = $3::uuid`,
      opts.omsFee ?? '1',
      opts.codPct ?? '10',
      plan.id,
    );
  } catch {
    /* columns do not exist yet: tests that need them fail on their own assertions */
  }
  const now = new Date();
  const cycle = await prisma.billingCycle.create({
    data: {
      companyId: c.id,
      billingPlanId: plan.id,
      startsAt: new Date(now.getTime() - 5 * 86_400_000),
      endsAt: new Date(now.getTime() + 25 * 86_400_000),
      status: 'active',
    },
  });
  const p = await prisma.product.create({
    data: { companyId: c.id, name: `P ${tag}`, sku: `FIN-${tag}`.toUpperCase(), weightKg: '1' },
  });
  const clientUser = await prisma.user.create({
    data: { email: `client-${tag}@example.test`, passwordHash: 'x', fullName: 'Client', role: 'client_admin', companyId: c.id },
  });
  return {
    id: c.id,
    planId: plan.id,
    cycleId: cycle.id,
    productId: p.id,
    client: { id: clientUser.id, email: clientUser.email, fullName: 'Client', role: 'client_admin', companyId: c.id, companyName: c.name },
  };
}

type OmsOpts = {
  status?: string;
  paymentMethod?: 'COD' | 'PREPAID' | 'CREDIT';
  cod?: string;
  codStatus?: 'pending' | 'available' | 'paid_out' | 'returned' | null;
  shippingFee?: string | null;
  createdAt?: Date;
  dispatchedAt?: Date;
  city?: string;
  cancelledFromStatus?: string;
};

async function omsOrder(co: Co, o: OmsOpts = {}) {
  const status = o.status ?? 'delivered';
  const createdAt = o.createdAt ?? AFTER;
  const dispatchedAt = o.dispatchedAt ?? AFTER;
  const dispatched = !['processing', 'ready_to_ship', 'waiting_for_confirmation'].includes(status);
  const outbound = await prisma.outboundOrder.create({
    data: {
      companyId: co.id,
      status: (status === 'delivered' ? 'delivered' : status === 'returned' ? 'returned' : dispatched ? 'out_for_delivery' : 'confirmed') as never,
      destinationAddress: 'Test address',
      requiredShipDate: createdAt,
      createdBy: superAdmin.id,
      shippedAt: dispatched ? dispatchedAt : null,
      createdAt,
    },
  });
  const order = await prisma.omsOrder.create({
    data: {
      companyId: co.id,
      outboundOrderId: outbound.id,
      status: status as never,
      requiredShipDate: createdAt,
      createdBy: superAdmin.id,
      paymentMethod: (o.paymentMethod ?? 'COD') as never,
      codAmount: o.paymentMethod && o.paymentMethod !== 'COD' ? null : o.cod ?? '10',
      currency: 'USD',
      shippingFee: o.shippingFee === undefined ? '3' : o.shippingFee,
      city: o.city ?? 'حلب',
      createdAt,
      deliveredAt: status === 'delivered' ? dispatchedAt : null,
      returnedAt: status === 'returned' ? dispatchedAt : null,
      cancelledFromStatus: (o.cancelledFromStatus ?? null) as never,
    },
  });
  await prisma.omsOrderLine.create({
    data: { omsOrderId: order.id, productId: co.productId, requestedQuantity: '1', lineNumber: 1 },
  });
  const codStatus = o.codStatus === undefined ? (o.paymentMethod && o.paymentMethod !== 'COD' ? null : 'available') : o.codStatus;
  let codRecordId: string | null = null;
  if (codStatus) {
    const rec = await prisma.codRecord.create({
      data: {
        companyId: co.id,
        omsOrderId: order.id,
        originalAmount: o.cod ?? '10',
        status: codStatus as never,
        createdBy: superAdmin.id,
        accountAmount: o.cod ?? '10',
        availableAt: codStatus === 'available' ? new Date() : null,
      },
    });
    codRecordId = rec.id;
  }
  return { id: order.id, outboundId: outbound.id, codRecordId };
}

async function inbound(co: Co, status = 'completed') {
  return prisma.inboundOrder.create({
    data: {
      companyId: co.id,
      status: status as never,
      expectedArrivalDate: AFTER,
      createdBy: superAdmin.id,
      completedAt: status === 'completed' ? AFTER : null,
      createdAt: AFTER,
    },
  });
}

async function standaloneOutbound(co: Co, status = 'delivered') {
  return prisma.outboundOrder.create({
    data: {
      companyId: co.id,
      status: status as never,
      destinationAddress: 'Standalone',
      requiredShipDate: AFTER,
      createdBy: superAdmin.id,
      shippedAt: AFTER,
      createdAt: AFTER,
    },
  });
}

async function endedCycleInvoice(co: Co, amount = '30', status: 'unpaid' | 'draft' | 'paid' = 'unpaid') {
  const ended = await prisma.billingCycle.create({
    data: {
      companyId: co.id,
      billingPlanId: co.planId,
      startsAt: new Date(Date.now() - 60 * 86_400_000),
      endsAt: new Date(Date.now() - 30 * 86_400_000),
      status: 'expired',
    },
  });
  const inv = await prisma.invoice.create({
    data: {
      companyId: co.id,
      billingCycleId: ended.id,
      status,
      subtotalAmount: amount,
      grandTotal: amount,
      totalAmount: amount,
      issuedAt: new Date(),
      lines: { create: [{ type: 'subscription', quantity: '1', unitPrice: amount, totalPrice: amount }] },
    },
  });
  return { cycleId: ended.id, invoiceId: inv.id };
}

const lineFor = (d: any, orderId: string) => d.lines.find((l: any) => l.orderId === orderId && l.kind !== 'correction');
const linesOfKind = (d: any, kind: string) => d.lines.filter((l: any) => l.kind === kind);

async function draftFor(co: Co, user: AuthPrincipal = finance) {
  return settlements().createDraft(user, { companyId: co.id });
}

async function settledFor(co: Co) {
  const d = await draftFor(co);
  await settlements().issue(finance, d.id);
  return settlements().settle(finance, d.id, {
    reference: `REF-${randomUUID().slice(0, 6)}`,
    reason: 'Paid by Sham Cash',
    negativeHandling: Number(d.summary.net) < 0 ? 'collected' : undefined,
  });
}

// ---------------------------------------------------------------------------------------------
// A. Billing plans

async function A1() {
  const co = await company();
  const plans = app.get(BillingPlansService);
  const updated = await plans.update(superAdmin, co.planId, { omsOrderFee: 2.25 } as never);
  assert.equal(money((updated as any).omsOrderFee), '2.25', 'plan returns the OMS fee');
}

async function A2() {
  const co = await company();
  const plans = app.get(BillingPlansService);
  await rejects(plans.update(superAdmin, co.planId, { codFeePercent: 150 } as never), /cod/i, 'COD % above 100');
  const ok = await plans.update(superAdmin, co.planId, { codFeePercent: 1.25 } as never);
  assert.equal(money((ok as any).codFeePercent), '1.25');
}

async function A3() {
  const rows = await prisma.$queryRawUnsafe<{ n: bigint }[]>(
    `SELECT count(*) AS n FROM billing_plans WHERE oms_order_fee IS NULL OR cod_fee_percent IS NULL`,
  ).catch(() => {
    throw new MissingFeatureError('MISSING FEATURE: billing_plans.oms_order_fee / cod_fee_percent columns');
  });
  assert.equal(Number(rows[0].n), 0, 'every plan has an OMS fee and COD %');
}

async function A4() {
  const companies = app.get(CompaniesService);
  const created = await companies.create({
    name: `Zero plan ${RUN}-${randomUUID().slice(0, 4)}`,
    contactEmail: `zero-${randomUUID().slice(0, 6)}@example.test`,
    country: 'SY',
    city: 'Aleppo',
    billingPlan: { cycleLengthDays: 30, omsOrderFee: 0, codFeePercent: 0, inboundOrderFee: 0, outboundOrderFee: 0, fixedSubscriptionFee: 0 },
  } as never);
  const plan = await prisma.billingPlan.findFirst({ where: { companyId: (created as any).id, active: true } });
  assert.ok(plan, 'a zero-priced plan is still an assigned plan');
}

async function A5() {
  const companies = app.get(CompaniesService);
  const name = `No plan ${RUN}-${randomUUID().slice(0, 4)}`;
  await rejects(
    companies.create({ name, contactEmail: `np-${randomUUID().slice(0, 6)}@example.test`, country: 'SY', city: 'Aleppo' } as never),
    /plan/i,
    'company without a plan',
  );
  assert.equal(await prisma.company.count({ where: { name } }), 0, 'no company left behind');
  const badName = `Bad plan ${RUN}-${randomUUID().slice(0, 4)}`;
  await rejects(
    companies.create({
      name: badName,
      contactEmail: `bp-${randomUUID().slice(0, 6)}@example.test`,
      country: 'SY',
      city: 'Aleppo',
      billingPlan: { cycleLengthDays: 0 },
    } as never),
    undefined,
    'invalid plan',
  );
  assert.equal(await prisma.company.count({ where: { name: badName } }), 0, 'plan failure leaves no company');
}

async function A6() {
  const co = await company({ omsFee: '1' });
  const plans = app.get(BillingPlansService);
  const before = new Date();
  await new Promise((r) => setTimeout(r, 20));
  await plans.update(superAdmin, co.planId, { omsOrderFee: 1.5 } as never);
  const ratesSvc = svc('modules/billing/billing-plan-rates.service', 'BillingPlanRatesService');
  assert.equal(money((await ratesSvc.ratesAt(co.id, before)).omsOrderFee), '1.00', 'older orders keep $1');
  assert.equal(money((await ratesSvc.ratesAt(co.id, new Date())).omsOrderFee), '1.50', 'newer orders use $1.50');
}

async function A7_guard() {
  const co = await company({ active: false });
  await rejects(app.get(BillingAccessService).assertOperationalBilling(co.id), undefined, 'inactive plan blocks operations');
  const ok = await company();
  await app.get(BillingAccessService).assertOperationalBilling(ok.id);
}

async function A8() {
  const co = await company({ active: false });
  await rejects(draftFor(co), /plan.*inactive|inactive.*plan/i, 'settlement for inactive plan');
}

async function A9() {
  const co = await company({ omsFee: '1.75', codPct: '2' });
  const other = await company({ omsFee: '9' });
  const clientBilling = svc('modules/client-portal/billing/client-billing.service', 'ClientBillingService');
  const mine = await method(clientBilling, 'getMyPlan')(co.client);
  assert.equal(money(mine.omsOrderFee), '1.75');
  assert.equal(money(mine.codFeePercent), '2.00');
  assert.ok(JSON.stringify(mine).indexOf(other.id) === -1, 'never another company');
}

// ---------------------------------------------------------------------------------------------
// B. Cycles and subscription

async function B1_guard() {
  const co = await company();
  await prisma.billingCycle.update({ where: { id: co.cycleId }, data: { endsAt: new Date(Date.now() - 1000) } });
  await app.get(BillingCycleProcessorService).processExpiredCycles();
  const next = await prisma.billingCycle.findFirst({ where: { companyId: co.id, status: { in: ['active', 'renewed'] } } });
  assert.ok(next && next.id !== co.cycleId, 'an ended cycle renews');
}

async function B2() {
  const co = await company({ subscription: '30' });
  await inbound(co);
  await standaloneOutbound(co, 'shipped');
  // As in the app: a cycle's draft invoice is created when the cycle starts and finalized when it ends.
  await app.get(BillingInvoiceCalculationService).recalculateForCompany(co.id, 'cycle_started' as never);
  await prisma.billingCycle.update({ where: { id: co.cycleId }, data: { endsAt: new Date(Date.now() - 1000) } });
  await app.get(BillingCycleProcessorService).processExpiredCycles();
  const inv = await prisma.invoice.findFirst({ where: { billingCycleId: co.cycleId }, include: { lines: true } });
  assert.ok(inv, 'cycle invoice exists');
  const types = inv!.lines.filter((l) => Number(l.totalPrice) !== 0 || l.type !== 'subscription').map((l) => l.type);
  assert.deepEqual([...new Set(types)], ['subscription'], `cycle invoice must hold subscription only, got ${types.join(',')}`);
}

async function B3() {
  const co = await company();
  const { invoiceId } = await endedCycleInvoice(co, '30');
  const d = await draftFor(co);
  const sub = linesOfKind(d, 'subscription');
  assert.equal(sub.length, 1, 'ended unpaid cycle fee included');
  assert.equal(sub[0].invoiceId, invoiceId);
  assert.equal(money(sub[0].amount), '-30.00');
}

async function B4() {
  const co = await company({ subscription: '30' });
  await omsOrder(co); // an empty draft is refused (F17), so give it something to settle
  const d = await draftFor(co);
  assert.equal(linesOfKind(d, 'subscription').length, 0, 'current cycle not yet due');
}

async function B5() {
  const co = await company();
  await endedCycleInvoice(co, '30');
  const d = await draftFor(co);
  await settlements().excludeLine(finance, d.id, linesOfKind(d, 'subscription')[0].id);
  await settlements().deleteDraft(finance, d.id);
  const again = await draftFor(co);
  assert.equal(linesOfKind(again, 'subscription').length, 1, 'removed fee is still owed');
}

async function B6() {
  const co = await company();
  const { invoiceId } = await endedCycleInvoice(co, '30');
  await settledFor(co);
  assert.equal((await prisma.invoice.findUnique({ where: { id: invoiceId } }))!.status, 'paid');
  await rejects(draftFor(co), /nothing|no eligible/i, 'nothing left to settle');
}

async function B7() {
  const co = await company();
  const { invoiceId } = await endedCycleInvoice(co, '30');
  await rejects(settlements().waiveSubscription(finance, invoiceId, { reason: '' }), /reason/i, 'waive without reason');
  await settlements().waiveSubscription(finance, invoiceId, { reason: 'Owner waived November' });
  assert.equal((await prisma.invoice.findUnique({ where: { id: invoiceId } }))!.status, 'cancelled');
}

async function B8() {
  const co = await company({ cycleDays: 25 });
  await prisma.billingCycle.update({ where: { id: co.cycleId }, data: { endsAt: new Date(Date.now() - 1000) } });
  await app.get(BillingCycleProcessorService).processExpiredCycles();
  const next = await prisma.billingCycle.findFirst({ where: { companyId: co.id, status: { in: ['active', 'renewed'] } } });
  assert.ok(next);
  const days = Math.round((next!.endsAt.getTime() - next!.startsAt.getTime()) / 86_400_000);
  assert.equal(days, 25, 'next cycle is 25 days');
}

// ---------------------------------------------------------------------------------------------
// C. Imdad shipping fee

async function defaultGroup() {
  const conf = await app.get(ShippingFeeService).getConfiguration();
  const groups = (conf as any).groups ?? [];
  const def = groups.find((g: any) => g.isDefault);
  if (!def) throw new MissingFeatureError('MISSING FEATURE: no default shipping-fee group (isDefault)');
  return def;
}

async function C1() {
  const def = await defaultGroup();
  const fees = app.get(ShippingFeeService);
  await rejects(method(fees, 'deleteGroup')(def.id), /default/i, 'delete default group');
  await rejects(fees.setGroupActive(def.id, { active: false } as never), /default/i, 'deactivate default group');
}

async function C2() {
  await defaultGroup();
  const n = await prisma.$queryRawUnsafe<{ n: bigint }[]>(
    `SELECT count(DISTINCT l.governorate) AS n FROM shipping_fee_group_locations l JOIN shipping_fee_groups g ON g.id = l.group_id WHERE g.is_default`,
  );
  assert.equal(Number(n[0].n), 14, 'default covers 14 governorates');
}

async function C5() {
  const co = await company();
  const o = await omsOrder(co, { shippingFee: '3' });
  const fees = app.get(ShippingFeeService);
  await method(fees, 'adjustOrderFee')(finance, o.id, { amount: 4, reason: 'Heavier than declared' });
  const order = await prisma.omsOrder.findUnique({ where: { id: o.id } });
  assert.equal(money(order!.shippingFee), '4.00');
  const history = await method(fees, 'orderFeeHistory')(o.id);
  assert.equal(money(history[0].from), '3.00', 'original value kept');
}

async function C7() {
  const co = await company();
  const o = await omsOrder(co);
  await rejects(method(app.get(ShippingFeeService), 'adjustOrderFee')(finance, o.id, { amount: 4, reason: '  ' }), /reason/i, 'empty reason');
}

async function C8() {
  const co = await company();
  const o = await omsOrder(co, { shippingFee: '3' });
  const fees = app.get(ShippingFeeService);
  await method(fees, 'adjustOrderFee')(finance, o.id, { amount: 4, reason: 'Heavier than declared' });
  const h = (await method(fees, 'orderFeeHistory')(o.id))[0];
  assert.deepEqual(
    { from: money(h.from), to: money(h.to), reason: h.reason, actorId: h.actorId, hasTime: !!h.at },
    { from: '3.00', to: '4.00', reason: 'Heavier than declared', actorId: finance.id, hasTime: true },
  );
}

// ---------------------------------------------------------------------------------------------
// D. Carrier cost

async function shipmentFor(outboundId: string, providerCode: string, quoted: { price: string; currency: string }) {
  await prisma.outboundOrder.update({
    where: { id: outboundId },
    data: { shippingQuotedPrice: quoted.price, shippingQuotedCurrency: quoted.currency },
  });
  const provider = await prisma.shippingProvider.upsert({
    where: { code: providerCode },
    update: {},
    create: { code: providerCode, name: providerCode },
  });
  return prisma.carrierShipment.create({
    data: { outboundOrderId: outboundId, providerId: provider.id, providerCode, status: 'created' },
  });
}

async function D1() {
  const co = await company();
  const o = await omsOrder(co);
  const sh = await shipmentFor(o.outboundId, 'BABEL_EXPRESS', { price: '250', currency: 'SYP_NEW' });
  const carrier = svc('modules/shipping/carrier-cost.service', 'CarrierCostService');
  await carrier.recordQuotedCost(sh.id);
  const after = await prisma.carrierShipment.findUnique({ where: { id: sh.id } });
  assert.equal(money(after!.shippingCost), '250.00');
  assert.equal(after!.currency, 'SYP_NEW');
  assert.equal(after!.shippingCostSource, 'quote');
  assert.equal(await prisma.carrierCostChange.count({ where: { carrierShipmentId: sh.id, source: 'quote' } }), 1, 'history row');
}

async function D2() {
  const co = await company();
  const o = await omsOrder(co);
  const sh = await shipmentFor(o.outboundId, 'SILA_SY', { price: '1.75', currency: 'USD' });
  const carrier = svc('modules/shipping/carrier-cost.service', 'CarrierCostService');
  await carrier.recordQuotedCost(sh.id);
  await carrier.recordQuotedCost(sh.id);
  const after = await prisma.carrierShipment.findUnique({ where: { id: sh.id } });
  assert.equal(money(after!.shippingCost), '1.75');
  assert.equal(await prisma.carrierCostChange.count({ where: { carrierShipmentId: sh.id } }), 1, 'recording twice adds one row');
}

async function D7() {
  const co = await company();
  const o = await omsOrder(co);
  const sh = await shipmentFor(o.outboundId, 'BABEL_EXPRESS', { price: '1', currency: 'USD' });
  const carrier = svc('modules/shipping/carrier-cost.service', 'CarrierCostService');
  await rejects(carrier.correctManually(operator, sh.id, { amount: 2, currency: 'USD', reason: 'Statement' }), /permission|forbidden|not allowed/i, 'operator');
  await rejects(carrier.correctManually(finance, sh.id, { amount: 2, currency: 'USD', reason: '' }), /reason/i, 'no reason');
  await carrier.correctManually(finance, sh.id, { amount: 2, currency: 'USD', reason: 'Babel statement week 48' });
  const ch = await prisma.carrierCostChange.findFirst({ where: { carrierShipmentId: sh.id, source: 'manual' } });
  assert.ok(ch, 'manual correction recorded with history');
}

// ---------------------------------------------------------------------------------------------
// E. COD page

async function E1() {
  const co = await company();
  const o = await omsOrder(co, { codStatus: 'pending' });
  const updated = await app.get(CodRecordsService).setStatus(o.codRecordId!, finance, 'available' as never);
  assert.equal((updated as any).status, 'available');
  const ev = await prisma.omsOrderEvent.findFirst({ where: { omsOrderId: o.id, eventType: 'cod.status_changed' }, orderBy: { createdAt: 'desc' } });
  assert.equal(ev?.createdBy, finance.id, 'actor recorded');
}

async function E2() {
  const co = await company();
  const o = await omsOrder(co, { codStatus: 'available' });
  await rejects(app.get(CodRecordsService).setStatus(o.codRecordId!, superAdmin, 'paid_out' as never), /settlement/i, 'manual paid out');
}

async function E3() {
  const co = await company();
  const o = await omsOrder(co, { codStatus: 'paid_out' });
  await rejects(app.get(CodRecordsService).setStatus(o.codRecordId!, superAdmin, 'available' as never), /settlement/i, 'leave paid out');
}

async function E4() {
  const co = await company();
  const o = await omsOrder(co, { codStatus: 'available' });
  const d = await draftFor(co);
  await rejects(app.get(CodRecordsService).setStatus(o.codRecordId!, superAdmin, 'pending' as never), new RegExp(d.number), 'held by draft');
}

async function E5() {
  const co = await company();
  const o = await omsOrder(co, { status: 'out_for_delivery', codStatus: 'pending' });
  await rejects(app.get(CodRecordsService).setStatus(o.codRecordId!, superAdmin, 'available' as never), /deliver/i, 'not delivered');
}

async function E6() {
  const co = await company();
  const ok = await omsOrder(co, { codStatus: 'pending' });
  const notDelivered = await omsOrder(co, { status: 'out_for_delivery', codStatus: 'pending' });
  const res = await method(app.get(CodRecordsService), 'setStatusBulk')(finance, [ok.codRecordId, notDelivered.codRecordId], 'available');
  assert.deepEqual(res.changed, [ok.codRecordId]);
  assert.equal(res.skipped.length, 1);
  assert.equal(res.skipped[0].id, notDelivered.codRecordId);
  assert.ok(res.skipped[0].reason, 'skip reason given');
}

async function E7() {
  const co = await company();
  const o = await omsOrder(co, { codStatus: 'available' });
  const order = await prisma.omsOrder.findUnique({ where: { id: o.id } });
  await rejects(app.get(CodRecordsService).setStatusByScan(superAdmin, order!.orderNumber, 'paid_out' as never), /settlement/i, 'scan paid out');
}

async function E8() {
  const co = await company();
  const o = await omsOrder(co, { cod: '120', codStatus: 'available' });
  const cod = app.get(CodRecordsService);
  await rejects(method(cod, 'correctAmount')(o.codRecordId, finance, { amount: 100, reason: '' }), /reason/i, 'no reason');
  await method(cod, 'correctAmount')(o.codRecordId, finance, { amount: 100, reason: 'Recorded 120 by mistake; carrier collected 100' });
  const rec = await prisma.codRecord.findUnique({ where: { id: o.codRecordId! }, include: { adjustments: true } });
  assert.equal(money(rec!.originalAmount), '120.00', 'original kept');
  assert.equal(money(rec!.adjustments.reduce((s, a) => s + Number(a.amount), 0)), '-20.00');
  const d = await draftFor(co);
  assert.equal(money(lineFor(d, o.id).cod), '100.00', 'settlement shows the corrected COD');
}

async function E9() {
  const co = await company({ codPct: '0', omsFee: '0' });
  const o = await omsOrder(co, { cod: '120', shippingFee: '0' });
  const first = await settledFor(co);
  await method(app.get(CodRecordsService), 'correctAmount')(o.codRecordId, finance, { amount: 100, reason: 'Recorded 120 by mistake' });
  const original = await settlements().get(finance, first.id);
  assert.equal(money(lineFor(original, o.id).cod), '120.00', 'old settlement unchanged');
  const next = await draftFor(co);
  const corr = next.lines.find((l: any) => l.kind === 'correction' && l.orderId === o.id);
  assert.ok(corr, 'correction line created');
  assert.equal(money(corr.cod), '-20.00');
  assert.equal(corr.referenceSettlementId, first.id);
}

// ---------------------------------------------------------------------------------------------
// F. Building a draft

async function F1to13() {
  const co = await company({ omsFee: '1', codPct: '10' });
  const delivered = await omsOrder(co, { cod: '10' });
  const pending = await omsOrder(co, { codStatus: 'pending' });
  const ofd = await omsOrder(co, { status: 'out_for_delivery', codStatus: null });
  const failed = await omsOrder(co, { status: 'failed_delivery', codStatus: null });
  const awaitingReturn = await omsOrder(co, { status: 'return_pending_receipt', codStatus: null });
  const returned = await omsOrder(co, { status: 'returned', codStatus: 'returned' });
  const prepaid = await omsOrder(co, { paymentMethod: 'PREPAID' });
  const preCutover = await omsOrder(co, { createdAt: BEFORE, dispatchedAt: BEFORE, cod: '25' });
  const missingFee = await omsOrder(co, { shippingFee: null });
  const cancelledAfterDispatch = await omsOrder(co, { status: 'cancelled', cancelledFromStatus: 'out_for_delivery', codStatus: null });
  const inb = await inbound(co, 'completed');
  const inbOpen = await inbound(co, 'in_progress');
  const out = await standaloneOutbound(co, 'delivered');
  const other = await company();
  const otherOrder = await omsOrder(other);

  const d = await draftFor(co);
  assert.equal(d.status, 'draft');
  const has = (id: string) => d.lines.some((l: any) => l.orderId === id);

  // F1
  assert.deepEqual(
    (({ cod, codFee, fulfillmentFee, shippingFee, net }) => ({ cod, codFee, fulfillmentFee, shippingFee, net }))(lineFor(d, delivered.id)),
    { cod: '10.00', codFee: '1.00', fulfillmentFee: '1.00', shippingFee: '3.00', net: '5.00' },
    'F1',
  );
  assert.ok(!has(pending.id), 'F2');
  assert.ok(!has(ofd.id) && !has(failed.id) && !has(awaitingReturn.id), 'F3');
  assert.deepEqual(
    (({ cod, codFee, fulfillmentFee, shippingFee }) => ({ cod, codFee, fulfillmentFee, shippingFee }))(lineFor(d, returned.id)),
    { cod: '0.00', codFee: '0.00', fulfillmentFee: '1.00', shippingFee: '3.00' },
    'F4',
  );
  assert.equal(lineFor(d, prepaid.id).cod, '0.00', 'F5');
  assert.equal(lineFor(d, prepaid.id).fulfillmentFee, '1.00', 'F5');
  assert.deepEqual(
    (({ cod, fulfillmentFee, shippingFee }) => ({ cod, fulfillmentFee, shippingFee }))(lineFor(d, preCutover.id)),
    { cod: '25.00', fulfillmentFee: '0.00', shippingFee: '0.00' },
    'F11',
  );
  assert.ok(lineFor(d, missingFee.id).flags.includes('missing_shipping_fee'), 'F12');
  assert.ok(!has(cancelledAfterDispatch.id), 'F13 not included');
  assert.ok(d.needsAttention.some((a: any) => a.orderId === cancelledAfterDispatch.id), 'F13 listed for attention');
  assert.ok(has(inb.id) && !has(inbOpen.id), 'F8');
  assert.equal(money(lineFor(d, inb.id).fulfillmentFee), '2.00', 'F8 inbound fee');
  assert.ok(has(out.id), 'F9 standalone outbound included');
  assert.ok(!has(delivered.outboundId), 'F9 OMS outbound never listed separately');
  assert.ok(!has(otherOrder.id), 'F10');
  await rejects(settlements().issue(finance, d.id), /shipping fee/i, 'F12 missing fee blocks issuing');
}

async function F6_F7() {
  const co = await company();
  const o = await omsOrder(co);
  await draftFor(co);
  await rejects(draftFor(co), /nothing|no eligible|already/i, 'F7 order held by the first draft');
  const co2 = await company();
  const o2 = await omsOrder(co2);
  await settledFor(co2);
  await omsOrder(co2);
  const next = await draftFor(co2);
  assert.ok(!next.lines.some((l: any) => l.orderId === o2.id && l.kind !== 'correction'), 'F6 settled order excluded');
  void o;
}

async function F14() {
  const co = await company({ omsFee: '1', codPct: '10' });
  for (let i = 0; i < 10; i += 1) await omsOrder(co, { cod: '10', shippingFee: '3' });
  const d = await draftFor(co);
  assert.deepEqual(
    (({ totalCod, totalCodFees, omsFees, shippingFees, totalFees, net }) => ({ totalCod, totalCodFees, omsFees, shippingFees, totalFees, net }))(d.summary),
    { totalCod: '100.00', totalCodFees: '10.00', omsFees: '10.00', shippingFees: '30.00', totalFees: '50.00', net: '50.00' },
  );
}

async function F17() {
  const co = await company();
  await rejects(draftFor(co), /nothing|no eligible/i, 'empty draft');
  await endedCycleInvoice(co, '30');
  const d = await draftFor(co);
  assert.equal(d.lines.length, 1, 'subscription-only draft is allowed');
}

// ---------------------------------------------------------------------------------------------
// G. Lifecycle

async function G1_G6() {
  const co = await company();
  await omsOrder(co);
  const d = await draftFor(co);
  assert.equal((await clientSettlements().list(co.client)).length, 0, 'G1 draft hidden from client');
  await settlements().issue(finance, d.id);
  const list = await clientSettlements().list(co.client);
  assert.equal(list.length, 1, 'G6 issued visible');
  await rejects(settlements().addCustomLine(finance, d.id, { title: 'X', amount: -1, reason: 'late' }), /issued|draft/i, 'G6 no edits after issue');
}

async function G2() {
  const co = await company();
  const o = await omsOrder(co);
  await omsOrder(co);
  const d = await draftFor(co);
  await settlements().excludeLine(finance, d.id, lineFor(d, o.id).id);
  await settlements().issue(finance, d.id);
  const next = await draftFor(co);
  assert.ok(lineFor(next, o.id), 'excluded order is free for a later settlement');
}

async function G3_G4() {
  const co = await company();
  const o = await omsOrder(co);
  const d = await draftFor(co);
  await rejects(settlements().addCustomLine(finance, d.id, { title: 'Special packing', amount: -5, reason: '' }), /reason/i, 'G3 reason');
  const withLine = await settlements().addCustomLine(finance, d.id, { title: 'Special packing', description: 'Gift wrap', amount: -5, reason: 'Client request' });
  assert.equal(money(linesOfKind(withLine, 'custom')[0].amount), '-5.00', 'G3');
  await rejects(settlements().editLine(finance, d.id, lineFor(d, o.id).id, { field: 'fulfillmentFee', amount: 2, reason: '' }), /reason/i, 'G4 reason');
  const edited = await settlements().editLine(finance, d.id, lineFor(d, o.id).id, { field: 'fulfillmentFee', amount: 2, reason: 'Fragile item' });
  assert.equal(lineFor(edited, o.id).fulfillmentFee, '2.00', 'G4');
}

async function G5() {
  const co = await company();
  const o = await omsOrder(co);
  const d = await draftFor(co);
  await prisma.omsOrder.update({ where: { id: o.id }, data: { status: 'returned', returnedAt: new Date() } });
  await prisma.codRecord.update({ where: { id: o.codRecordId! }, data: { status: 'returned' } });
  const refreshed = await settlements().get(finance, d.id);
  assert.ok(lineFor(refreshed, o.id).flags.includes('changed_since_draft'), 'change highlighted');
  await rejects(settlements().issue(finance, d.id), /review|changed/i, 'blocked until reviewed');
}

async function G7() {
  const co = await company();
  const o = await omsOrder(co);
  const { invoiceId } = await endedCycleInvoice(co, '2');
  const d = await draftFor(co);
  await settlements().issue(finance, d.id);
  await rejects(settlements().settle(finance, d.id, { reference: '', reason: 'paid' }), /reference/i, 'reference required');
  const s = await settlements().settle(finance, d.id, { reference: 'SHAM-123', reason: 'Paid by Sham Cash' });
  assert.equal(s.status, 'settled');
  assert.equal(s.settledById, finance.id);
  assert.equal((await prisma.codRecord.findUnique({ where: { id: o.codRecordId! } }))!.status, 'paid_out');
  assert.equal((await prisma.invoice.findUnique({ where: { id: invoiceId } }))!.status, 'paid');
}

async function G8_G9() {
  const co = await company();
  await omsOrder(co);
  const d = await draftFor(co);
  await settlements().issue(finance, d.id);
  const args = { reference: 'R-1', reason: 'paid' };
  const results = await Promise.allSettled([settlements().settle(finance, d.id, args), settlements().settle(superAdmin, d.id, args)]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1, 'G8 exactly one settle succeeds');

  const co2 = await company();
  await omsOrder(co2);
  const key = `idem-${randomUUID()}`;
  const a = await settlements().createDraft(finance, { companyId: co2.id, idempotencyKey: key });
  const b = await settlements().createDraft(finance, { companyId: co2.id, idempotencyKey: key });
  assert.equal(a.id, b.id, 'G9 same key, same draft');
  assert.equal(await prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) n FROM settlements WHERE company_id = $1::uuid`, co2.id).then((r) => Number(r[0].n)), 1);
}

async function G10_G11() {
  const co = await company();
  const o = await omsOrder(co);
  const d = await draftFor(co);
  await rejects(settlements().reverse(finance, d.id, { reason: 'x' }), /settled/i, 'G11 draft cannot be reversed');
  await settlements().issue(finance, d.id);
  await rejects(settlements().reverse(finance, d.id, { reason: 'x' }), /settled/i, 'G11 issued cannot be reversed');
  await settlements().settle(finance, d.id, { reference: 'R', reason: 'paid' });
  await rejects(settlements().reverse(finance, d.id, { reason: '' }), /reason/i, 'G10 reason');
  const r = await settlements().reverse(finance, d.id, { reason: 'Marked settled by mistake, nothing sent' });
  assert.equal(r.status, 'issued');
  assert.equal((await prisma.codRecord.findUnique({ where: { id: o.codRecordId! } }))!.status, 'available');
}

async function G12_G13() {
  const co = await company();
  const o = await omsOrder(co);
  const d = await draftFor(co);
  await settlements().issue(finance, d.id);
  await rejects(settlements().cancel(finance, d.id, { reason: '' }), /reason/i, 'G12 reason');
  await settlements().cancel(finance, d.id, { reason: 'Wrong client' });
  const seen = await clientSettlements().list(co.client);
  assert.equal(seen[0].status, 'cancelled', 'G12 client sees cancelled');
  const d2 = await draftFor(co);
  assert.ok(lineFor(d2, o.id), 'G12 items freed');
  await settlements().deleteDraft(finance, d2.id);
  const d3 = await draftFor(co);
  assert.ok(lineFor(d3, o.id), 'G13 items freed');
}

async function G14() {
  const co = await company();
  await omsOrder(co);
  await omsOrder(co);
  settlements(); // fail as MISSING FEATURE before the parallel calls swallow the error
  const results = await Promise.allSettled([draftFor(co, finance), draftFor(co, superAdmin)]);
  const ok = results.filter((r) => r.status === 'fulfilled');
  assert.equal(ok.length, 1, 'only one draft reserves the orders');
  const failure = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
  assert.match(String(failure.reason?.message), /already|conflict|nothing|no eligible/i);
}

async function G15_G16() {
  const co = await company({ omsFee: '1' });
  await omsOrder(co, { status: 'returned', codStatus: 'returned' });
  const d = await draftFor(co);
  assert.equal(d.summary.net, '-4.00');
  await settlements().issue(finance, d.id);
  await rejects(settlements().settle(finance, d.id, { reference: 'R', reason: 'r' }), /negative|carry|collect/i, 'G15 choice needed');
  await settlements().settle(finance, d.id, { reference: 'R', reason: 'r', negativeHandling: 'carry_forward' });
  await omsOrder(co, { cod: '50' });
  const next = await draftFor(co);
  const cf = linesOfKind(next, 'carry_forward');
  assert.equal(cf.length, 1, 'G15 carried once');
  assert.equal(money(cf[0].amount), '-4.00');
  await settlements().deleteDraft(finance, next.id);
  const again = await draftFor(co);
  assert.equal(linesOfKind(again, 'carry_forward').length, 1, 'still owed after deleting the draft');

  const co2 = await company({ omsFee: '1' });
  await omsOrder(co2, { status: 'returned', codStatus: 'returned' });
  const d2 = await draftFor(co2);
  await settlements().issue(finance, d2.id);
  await settlements().settle(finance, d2.id, { reference: 'R', reason: 'r', negativeHandling: 'collected' });
  await omsOrder(co2);
  const n2 = await draftFor(co2);
  assert.equal(linesOfKind(n2, 'carry_forward').length, 0, 'G16 collected is never carried');
}

async function G17() {
  const co = await company();
  await omsOrder(co);
  await rejects(draftFor(co, operator), /permission|forbidden|not allowed/i, 'operator');
  await rejects(draftFor(co, whManager), /permission|forbidden|not allowed/i, 'warehouse manager');
  const d = await draftFor(co, superAdmin);
  await settlements().get(whManager, d.id);
}

// ---------------------------------------------------------------------------------------------
// H. Corrections after settlement

async function H1_H5_H6() {
  const co = await company({ omsFee: '1', codPct: '1' });
  const o = await omsOrder(co, { cod: '100' });
  const first = await settledFor(co);
  const snapshot = JSON.stringify((await settlements().get(finance, first.id)).lines);
  await prisma.omsOrder.update({ where: { id: o.id }, data: { status: 'returned', returnedAt: new Date() } });
  await prisma.codRecord.update({ where: { id: o.codRecordId! }, data: { status: 'returned' } });
  const next = await draftFor(co);
  const corr = next.lines.filter((l: any) => l.kind === 'correction' && l.orderId === o.id);
  assert.equal(corr.length, 1, 'H1 one correction');
  assert.equal(money(corr[0].cod), '-100.00');
  assert.equal(money(corr[0].codFee), '-1.00');
  assert.equal(corr[0].referenceSettlementId, first.id);
  assert.match(corr[0].reason, /return/i, 'automatic reason');
  assert.equal(JSON.stringify((await settlements().get(finance, first.id)).lines), snapshot, 'H5 original unchanged');
  await settlements().issue(finance, next.id);
  await settlements().settle(finance, next.id, { reference: 'R2', reason: 'r', negativeHandling: 'collected' });
  await endedCycleInvoice(co, '1');
  const third = await draftFor(co);
  assert.equal(third.lines.filter((l: any) => l.kind === 'correction').length, 0, 'H6 correction appears once');
}

async function H2() {
  const co = await company({ omsFee: '1', codPct: '1' });
  const o = await omsOrder(co, { cod: '100' });
  await settledFor(co);
  await prisma.codAdjustment.create({ data: { codRecordId: o.codRecordId!, amount: '-40', reason: 'Partial return', createdBy: superAdmin.id } });
  const next = await draftFor(co);
  const corr = next.lines.find((l: any) => l.kind === 'correction' && l.orderId === o.id);
  assert.equal(money(corr.cod), '-40.00');
  assert.equal(money(corr.codFee), '-0.40');
}

async function H4() {
  const co = await company();
  const o = await omsOrder(co, { shippingFee: '3' });
  await settledFor(co);
  await method(app.get(ShippingFeeService), 'adjustOrderFee')(finance, o.id, { amount: 4, reason: 'Heavier than declared' });
  const next = await draftFor(co);
  const corr = next.lines.find((l: any) => l.kind === 'correction' && l.orderId === o.id);
  assert.equal(money(corr.shippingFee), '1.00');
  assert.equal(money(corr.net), '-1.00');
}

// ---------------------------------------------------------------------------------------------
// I/J. Dashboard and client view

async function I1() {
  const co = await company({ omsFee: '0', codPct: '0' });
  await omsOrder(co, { cod: '7', codStatus: 'pending', shippingFee: '0' });
  await omsOrder(co, { cod: '11', shippingFee: '0' });
  const dash = await settlements().dashboard(finance, { companyId: co.id });
  assert.equal(money(dash.codPending), '7.00');
  assert.equal(money(dash.codAvailableUnsettled), '11.00');
  const d = await draftFor(co);
  await settlements().issue(finance, d.id);
  const dash2 = await settlements().dashboard(finance, { companyId: co.id });
  assert.equal(money(dash2.owedToClients), '11.00');
  assert.equal(money(dash2.owedByClients), '0.00');
}

async function J1_J2() {
  const co = await company();
  const o = await omsOrder(co);
  await shipmentFor(o.outboundId, 'BABEL_EXPRESS', { price: '1', currency: 'USD' });
  const d = await draftFor(co);
  await settlements().issue(finance, d.id);
  const view = await clientSettlements().get(co.client, d.id);
  const text = JSON.stringify(view);
  for (const k of ['carrierCost', 'shippingMargin', 'fxRate', 'BABEL']) assert.ok(!text.includes(k), `client view leaks ${k}`);
  const other = await company();
  await rejects(clientSettlements().get(other.client, d.id), /not found|forbidden/i, 'other client');
}

// ---------------------------------------------------------------------------------------------
// K. Historical migration

async function K1_K7() {
  const mig = feature<any>('modules/settlements/historical-migration', 'runHistoricalFinanceMigration');
  const co = await company();
  const legacyUnpaid = await endedCycleInvoice(co, '45', 'unpaid');
  const legacyDraft = await endedCycleInvoice(co, '12', 'draft');
  const legacyPaid = await endedCycleInvoice(co, '30', 'paid');
  await omsOrder(co, { createdAt: BEFORE, dispatchedAt: BEFORE, cod: '25' });
  await omsOrder(co, { createdAt: BEFORE, dispatchedAt: BEFORE, codStatus: 'paid_out' });
  const opts = { cutoverAt: CUTOVER, companyIds: [co.id] };
  const count = () => prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) n FROM settlements WHERE company_id = $1::uuid`, co.id).then((r) => Number(r[0].n));

  const dry = await mig.runHistoricalFinanceMigration(prisma, { ...opts, dryRun: true });
  assert.equal(await count(), 0, 'K1 dry run writes nothing');
  assert.ok(dry.report && typeof dry.report.companies === 'number', 'K1 report');

  await mig.runHistoricalFinanceMigration(prisma, { ...opts, dryRun: false });
  const rows = await prisma.$queryRawUnsafe<{ status: string; id: string }[]>(`SELECT status::text, id FROM settlements WHERE company_id = $1::uuid`, co.id);
  assert.equal(rows.length, 1, 'K2 one draft for the client');
  assert.equal(rows[0].status, 'draft', 'K2 draft only');

  await mig.runHistoricalFinanceMigration(prisma, { ...opts, dryRun: false });
  assert.equal(await count(), 1, 'K3 rerun adds nothing');

  const d = await settlements().get(finance, rows[0].id);
  const invoiceLines = linesOfKind(d, 'subscription').map((l: any) => l.invoiceId).sort();
  assert.deepEqual(invoiceLines, [legacyDraft.invoiceId, legacyUnpaid.invoiceId].sort(), 'K5 unpaid and draft invoices, not paid');
  assert.ok(!invoiceLines.includes(legacyPaid.invoiceId));
  assert.equal((await prisma.invoice.findUnique({ where: { id: legacyUnpaid.invoiceId } }))!.status, 'unpaid', 'K7 legacy invoice untouched');
}

async function K4() {
  const mig = feature<any>('modules/settlements/historical-migration', 'runHistoricalFinanceMigration');
  const co = await company();
  await endedCycleInvoice(co, '45', 'unpaid');
  await omsOrder(co, { createdAt: BEFORE, dispatchedAt: BEFORE });
  await rejects(
    mig.runHistoricalFinanceMigration(prisma, { cutoverAt: CUTOVER, companyIds: [co.id], dryRun: false, failAfterCompanies: 0 }),
    /simulated/i,
    'simulated failure',
  );
  await mig.runHistoricalFinanceMigration(prisma, { cutoverAt: CUTOVER, companyIds: [co.id], dryRun: false });
  const n = await prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) n FROM settlements WHERE company_id = $1::uuid`, co.id);
  assert.equal(Number(n[0].n), 1, 'K4 retry after failure, no duplicates');
}

async function K6() {
  const mig = feature<any>('modules/settlements/historical-migration', 'runHistoricalFinanceMigration');
  const co = await company();
  const weird = await omsOrder(co, { status: 'cancelled', codStatus: 'pending', createdAt: BEFORE, dispatchedAt: BEFORE });
  const res = await mig.runHistoricalFinanceMigration(prisma, { cutoverAt: CUTOVER, companyIds: [co.id], dryRun: true });
  assert.ok(res.report.needsReview.some((r: any) => r.orderId === weird.id), 'K6 ambiguous record reported');
}

// ---------------------------------------------------------------------------------------------
// L. Guards

async function L4_guard() {
  const co = await company();
  const o = await omsOrder(co, { codStatus: null });
  const rec = await app.get(CodRecordsService).generateForDeliveredOrder(superAdmin, o.id);
  assert.ok(rec, 'COD record still created for a delivered COD order');
}

// ---------------------------------------------------------------------------------------------

const cases: Array<[string, () => Promise<void>]> = [
  ['A1 plan saves and returns an OMS fee', A1],
  ['A2 COD % above 100 is rejected; 1.25 accepted', A2],
  ['A3 every existing plan has an OMS fee and COD %', A3],
  ['A4 company with a zero-priced plan', A4],
  ['A5 company without a plan is rejected and nothing is left behind', A5],
  ['A6 rate in force when the order was created', A6],
  ['A7 (guard) inactive plan blocks operations; active plan does not', A7_guard],
  ['A8 settlement for an inactive plan gives a clear error', A8],
  ['A9 client sees only its own plan', A9],
  ['B1 (guard) ended cycle still renews', B1_guard],
  ['B2 cycle-end invoice holds the subscription only', B2],
  ['B3 ended unpaid cycle fee goes into the next draft', B3],
  ['B4 current cycle fee is not included', B4],
  ['B5 removing the fee from a draft keeps it owed', B5],
  ['B6 settled cycle fee never appears again', B6],
  ['B7 waiving needs a reason and cancels the fee', B7],
  ['B8 25-day cycle is respected', B8],
  ['C1 default shipping group cannot be deleted or switched off', C1],
  ['C2 default template covers 14 governorates', C2],
  ['C5 order keeps its fee history; original kept', C5],
  ['C7 changing an order fee without a reason is rejected', C7],
  ['C8 fee change stores old, new, who, when, why', C8],
  ['D1 Babel quote saved as carrier cost with history', D1],
  ['D2 Sila quote saved once', D2],
  ['D7 manual carrier-cost correction: role and reason', D7],
  ['E1 pending -> available on a delivered order records the actor', E1],
  ['E2 manual paid out is refused', E2],
  ['E3 leaving paid out from the COD page is refused', E3],
  ['E4 COD held by a draft cannot change; error names it', E4],
  ['E5 available only for delivered orders', E5],
  ['E6 bulk available reports changed and skipped', E6],
  ['E7 scan follows the same rules', E7],
  ['E8 COD correction: reason, original kept, settlement shows corrected value', E8],
  ['E9 COD correction after settlement becomes a correction line', E9],
  ['F1-F13 draft eligibility and amounts', F1to13],
  ['F6/F7 settled or reserved orders are excluded', F6_F7],
  ['F14 owner example totals', F14],
  ['F17 empty draft refused; subscription-only allowed', F17],
  ['G1/G6 draft hidden; issued visible and locked', G1_G6],
  ['G2 excluded order is freed', G2],
  ['G3/G4 custom line and line edit need a reason', G3_G4],
  ['G5 order changed while in draft blocks issuing', G5],
  ['G7 settle: reference, paid out, invoice paid, actor', G7],
  ['G8/G9 concurrent settle and idempotent create', G8_G9],
  ['G10/G11 reverse rules', G10_G11],
  ['G12/G13 cancel issued and delete draft free items', G12_G13],
  ['G14 two drafts at once: one wins', G14],
  ['G15/G16 negative net: carry forward once, collected never carried', G15_G16],
  ['G17 roles for settlements', G17],
  ['H1/H5/H6 late return correction', H1_H5_H6],
  ['H2 partial return correction', H2],
  ['H4 shipping-fee change correction', H4],
  ['I1 dashboard figures', I1],
  ['J1/J2 client view has no carrier data; other client refused', J1_J2],
  ['K1-K3/K5/K7 historical migration', K1_K7],
  ['K4 retry after a failure', K4],
  ['K6 ambiguous records reported', K6],
  ['L4 (guard) COD record still generated on delivery', L4_guard],
];

async function main() {
  prepareTestAppEnvironment();
  app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  const seedAdmin = await prisma.user.findFirst({ where: { email: 'superadmin@emdad.example' } });
  if (!seedAdmin) throw new Error('Seed user superadmin@emdad.example not found (run on a seeded test database).');
  superAdmin = { id: seedAdmin.id, companyId: null, role: 'super_admin', email: seedAdmin.email, tenantScope: 'all', authorizedCompanyIds: [] };
  finance = await internalUser('finance');
  operator = await internalUser('wh_operator');
  whManager = await internalUser('wh_manager');

  const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
  let pass = 0;
  let missing = 0;
  let wrong = 0;
  for (const [name, run] of cases) {
    if (only && !only.test(name)) continue;
    try {
      await run();
      pass += 1;
      console.log(`PASS  ${name}`);
    } catch (err) {
      const e = err as Error;
      if (e instanceof MissingFeatureError || e.name === 'MissingFeatureError') {
        missing += 1;
        console.log(`FAIL  ${name}\n      ${e.message}`);
      } else {
        wrong += 1;
        console.log(`FAIL  ${name}\n      ${e.name}: ${e.message.split('\n')[0]}`);
      }
    }
  }
  console.log(`\n${pass} passed, ${missing + wrong} failed (${missing} missing feature, ${wrong} wrong behaviour).`);
  await app.close();
  await prisma.$disconnect();
  if (missing + wrong > 0) process.exit(1);
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});

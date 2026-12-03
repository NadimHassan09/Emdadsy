/**
 * Milestone 8 (Billing plan) cases of the finance database suite. Each case calls the service a
 * real button calls (company create, plan edit, warehouse dispatch sync, cycle processor, client
 * billing page) on a throwaway company it creates and removes.
 */
import { strict as assert } from 'node:assert';

import { randomUUID } from 'node:crypto';

import { CompanyStatus, Prisma, PrismaClient, UserRole } from '@prisma/client';

import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { BillingAccessService } from '../../modules/billing/billing-access.service';
import { BillingCycleProcessorService } from '../../modules/billing/billing-cycle-processor.service';
import { BillingCyclesService } from '../../modules/billing/billing-cycles.service';
import { BillingInvoicesService } from '../../modules/billing/billing-invoices.service';
import { BillingPlansService } from '../../modules/billing/billing-plans.service';
import { PLAN_CHANGE_WARNING, type PlanInput } from '../../modules/billing/plan/plan-rules';
import { subscriptionItems } from '../../modules/billing/plan/plan-store';
import { ClientBillingService } from '../../modules/client-portal/billing/client-billing.service';
import { CompaniesService } from '../../modules/companies/companies.service';
import { BILLING_RLS_TABLES } from '../../modules/finance/finance-rls-tables';
import {
  PLAN_RATES_ENTITY,
  PLAN_RATES_FIELD,
  flagPlansWithoutRates,
} from '../../modules/finance/missing-values/missing-values.service';
import { OmsOutboundSyncService } from '../../modules/oms/oms-outbound-sync.service';

import { seedAdminId } from './finance-fixtures';

type Case = { name: string; run: () => Promise<void> };

const RULE = {
  baseWeightKg: 5,
  baseUnits: 3,
  basePrice: 2,
  weightStepKg: 5,
  weightStepPrice: 1,
  unitStep: 3,
  unitStepPrice: 1,
};

export function planInput(over: Partial<PlanInput> = {}): PlanInput {
  return {
    cycleLengthDays: 30,
    fixedSubscriptionFee: 10,
    codFeePercent: 10,
    rules: { inbound: { ...RULE }, outbound: { ...RULE }, oms: { ...RULE } },
    ...over,
  };
}

const noop = () => undefined;
const stubAudit = { fromUser: async () => undefined, system: async () => undefined };
const stubRealtime = new Proxy({}, { get: () => noop });
const stubInvoiceCalc = { recalculateForCompany: async () => undefined, finalizeCycleInvoice: async () => undefined };
const stubNotifications = new Proxy({}, { get: () => async () => undefined });

export function m8Cases(prisma: PrismaClient): Case[] {
  const access = new CompanyAccessService(prisma as never);
  const companies = new CompaniesService(prisma as never, access, null as never, null as never);
  const plans = new BillingPlansService(
    prisma as never,
    access,
    { assertVolumeAllocation: async () => undefined, assertWeightAllocation: async () => undefined } as never,
    null as never,
    stubInvoiceCalc as never,
    stubAudit as never,
    stubNotifications as never,
    stubRealtime as never,
  );
  const cycles = new BillingCyclesService(prisma as never, access, stubAudit as never);
  const processor = new BillingCycleProcessorService(
    prisma as never,
    cycles,
    stubInvoiceCalc as never,
    stubNotifications as never,
    stubAudit as never,
    null as never,
    stubRealtime as never,
  );
  const billingAccess = new BillingAccessService(prisma as never);
  const sync = new OmsOutboundSyncService(prisma as never, { record: async () => undefined } as never, null as never);

  async function admin() {
    return {
      id: await seedAdminId(prisma),
      role: 'super_admin' as UserRole,
      companyId: null,
      tenantScope: 'all' as const,
      authorizedCompanyIds: [],
      email: 'finance-suite@emdad.example',
    } as never;
  }

  /** Company + plan through the company-create button path; returns its cleanup. */
  async function newCompany(input: PlanInput = planInput()) {
    const tag = randomUUID().slice(0, 8);
    const company = await companies.create(
      {
        name: `Finance M8 ${tag}`,
        contactEmail: `m8-${tag}@emdad.example`,
        country: 'Syria',
        city: 'Damascus',
        plan: input,
      } as never,
      await admin(),
    );
    const cleanup = async () => {
      const id = company.id;
      // audit_logs is append-only and references the company, so the company row stays (archived)
      // with its audit rows; everything else the case made is removed.
      await prisma.orderFeeSnapshot.deleteMany({ where: { companyId: id } });
      await prisma.billingPlanChange.deleteMany({ where: { companyId: id } });
      await prisma.outboundOrder.deleteMany({ where: { companyId: id } });
      await prisma.product.deleteMany({ where: { companyId: id } });
      await prisma.billingCycle.deleteMany({ where: { companyId: id } });
      await prisma.billingPlan.updateMany({ where: { companyId: id }, data: { active: false } });
      await prisma.company.update({ where: { id }, data: { status: 'archived' } });
    };
    return { companyId: company.id, cleanup };
  }

  /** audit_logs is a raw partitioned table (no Prisma model). */
  async function auditCount(action: string, resourceId: string): Promise<number> {
    const rows = await prisma.$queryRaw<{ n: bigint }[]>`SELECT COUNT(*)::bigint AS n FROM audit_logs WHERE action = ${action} AND resource_id = ${resourceId}::uuid`;
    return Number(rows[0]?.n ?? 0);
  }

  /** Reads as a role without BYPASSRLS, with the app's tenant settings (same probe as FIN-0211). */
  async function asBillingRlsProbe<T>(role: string, companyId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>) {
    await prisma.$executeRawUnsafe(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'finance_rls_probe') THEN
        CREATE ROLE finance_rls_probe NOLOGIN NOBYPASSRLS;
      END IF; END $$;`);
    for (const t of BILLING_RLS_TABLES) await prisma.$executeRawUnsafe(`GRANT SELECT ON ${t} TO finance_rls_probe`);
    return prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL ROLE finance_rls_probe');
      await tx.$executeRaw`SELECT set_config('app.user_role', ${role}, true)`;
      await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyId}, true)`;
      return fn(tx);
    });
  }

  async function activePlanId(companyId: string) {
    const p = await prisma.billingPlan.findFirstOrThrow({ where: { companyId, active: true }, select: { id: true } });
    return p.id;
  }

  /** An outbound order that left the warehouse: 2 units of a 6 kg product = 12 kg, 2 units. */
  async function shippedOutbound(companyId: string) {
    const createdBy = await seedAdminId(prisma);
    const tag = randomUUID().slice(0, 8);
    const product = await prisma.product.create({
      data: { companyId, name: `M8 product ${tag}`, sku: `M8-${tag}`, weightKg: new Prisma.Decimal(6) },
      select: { id: true },
    });
    const outbound = await prisma.outboundOrder.create({
      data: {
        companyId,
        status: 'shipped',
        shippedAt: new Date(),
        destinationAddress: 'Damascus',
        requiredShipDate: new Date(),
        createdBy,
        lines: { create: [{ productId: product.id, requestedQuantity: 2, pickedQuantity: 2, lineNumber: 1 }] },
      },
      select: { id: true },
    });
    return outbound.id;
  }

  return [
    {
      name: 'FIN-0061 a company cannot be created without a valid plan; with one, company, plan, rules and first cycle are saved together',
      run: async () => {
        const before = await prisma.company.count();
        await assert.rejects(
          companies.create({ name: 'No plan', contactEmail: 'np@emdad.example', country: 'Syria', city: 'Damascus' } as never, await admin()),
          /A billing plan is required/,
        );
        await assert.rejects(
          companies.create(
            { name: 'Bad plan', contactEmail: 'bp@emdad.example', country: 'Syria', city: 'Damascus', plan: planInput({ codFeePercent: 120 }) } as never,
            await admin(),
          ),
          /COD fee must be a percentage/,
        );
        assert.equal(await prisma.company.count(), before, 'a refused company leaves nothing behind');

        const c = await newCompany();
        try {
          const plan = await prisma.billingPlan.findFirstOrThrow({
            where: { companyId: c.companyId, active: true },
            include: { feeRules: true, billingCycles: true },
          });
          assert.equal(plan.fixedSubscriptionFee.toFixed(2), '10.00');
          assert.equal(plan.codFeePercent.toFixed(2), '10.00');
          assert.equal(plan.cycleLengthDays, 30);
          assert.deepEqual(plan.feeRules.map((r) => r.kind).sort(), ['inbound_order', 'oms_order', 'outbound_order']);
          assert.equal(plan.billingCycles.length, 1, 'one first cycle');
          const audit = await auditCount('finance.plan.created', plan.id);
          assert.equal(audit, 1, 'the plan creation is audited with the company');
        } finally {
          await c.cleanup();
        }
      },
    },
    {
      name: 'FIN-0064 the fee is fixed when the order leaves the warehouse; a later plan edit never changes it',
      run: async () => {
        const c = await newCompany();
        try {
          const outboundId = await shippedOutbound(c.companyId);
          // Warehouse dispatch path: every outbound status change calls syncFromOutbound in its transaction.
          await prisma.$transaction((tx) => sync.syncFromOutbound(tx, outboundId));
          let snap = await prisma.orderFeeSnapshot.findUniqueOrThrow({
            where: { orderKind_orderId: { orderKind: 'outbound_order', orderId: outboundId } },
          });
          // 12 kg -> 2 started weight steps; 2 units -> within the 3 base units: 2 + 2 x 1 = 4.00.
          assert.equal(snap.fulfillmentFee.toFixed(2), '4.00');
          assert.equal(snap.weightSteps, 2);
          assert.equal(snap.unitSteps, 0);
          assert.equal(snap.codFeePercent.toFixed(2), '10.00');

          // Admin edits the plan (Billing > Plans > Edit).
          await plans.update(await admin(), await activePlanId(c.companyId), {
            rules: { inbound: RULE, outbound: { ...RULE, basePrice: 50 }, oms: RULE },
            codFeePercent: 20,
          } as never);
          await prisma.$transaction((tx) => sync.syncFromOutbound(tx, outboundId));
          snap = await prisma.orderFeeSnapshot.findUniqueOrThrow({
            where: { orderKind_orderId: { orderKind: 'outbound_order', orderId: outboundId } },
          });
          assert.equal(snap.fulfillmentFee.toFixed(2), '4.00', 'the price fixed when it left is kept');
          assert.equal(snap.codFeePercent.toFixed(2), '10.00');
          assert.equal(await prisma.orderFeeSnapshot.count({ where: { companyId: c.companyId } }), 1, 'fixed once');

          // An order leaving after the edit follows the new plan (Q-06).
          const later = await shippedOutbound(c.companyId);
          await prisma.$transaction((tx) => sync.syncFromOutbound(tx, later));
          const laterSnap = await prisma.orderFeeSnapshot.findUniqueOrThrow({
            where: { orderKind_orderId: { orderKind: 'outbound_order', orderId: later } },
          });
          assert.equal(laterSnap.fulfillmentFee.toFixed(2), '52.00');
        } finally {
          await c.cleanup();
        }
      },
    },
    {
      name: 'FIN-0068 a plan price change records one pending settlement request with the warning; saving the same prices records none',
      run: async () => {
        const c = await newCompany();
        try {
          const planId = await activePlanId(c.companyId);
          const res = (await plans.update(await admin(), planId, { fixedSubscriptionFee: 15 } as never)) as {
            planChange: { id: string; warning: string } | null;
          };
          assert.ok(res.planChange, 'the change is returned with its warning');
          assert.equal(res.planChange.warning, PLAN_CHANGE_WARNING);
          const rows = await prisma.billingPlanChange.findMany({ where: { companyId: c.companyId } });
          assert.equal(rows.length, 1);
          assert.equal(rows[0].settlementStatus, 'pending', 'waiting for the settlement builder (Milestone 10)');
          assert.equal((rows[0].previousPrices as { fixedSubscriptionFee: string }).fixedSubscriptionFee, '10.00');
          assert.equal((rows[0].newPrices as { fixedSubscriptionFee: string }).fixedSubscriptionFee, '15.00');
          assert.equal(await auditCount('finance.plan.changed', planId), 1);

          const same = (await plans.update(await admin(), planId, { fixedSubscriptionFee: 15 } as never)) as {
            planChange: unknown;
          };
          assert.equal(same.planChange, null);
          assert.equal(await prisma.billingPlanChange.count({ where: { companyId: c.companyId } }), 1);

          await assert.rejects(
            plans.update(await admin(), planId, { rules: { inbound: { ...RULE, weightStepKg: 0 }, outbound: RULE, oms: RULE } } as never),
            /weight step price needs a weight step/,
          );
        } finally {
          await c.cleanup();
        }
      },
    },
    {
      name: 'FIN-0082 an expired cycle renews once even when the processor runs twice; unpaid cycles accumulate with their own subscription',
      run: async () => {
        const c = await newCompany();
        try {
          const first = await prisma.billingCycle.findFirstOrThrow({ where: { companyId: c.companyId } });
          const past = new Date(Date.now() - 2 * 86_400_000);
          await prisma.billingCycle.update({
            where: { id: first.id },
            data: { startsAt: new Date(past.getTime() - 30 * 86_400_000), endsAt: past },
          });
          await plans.update(await admin(), await activePlanId(c.companyId), { fixedSubscriptionFee: 12 } as never);

          await processor.processExpiredCycles({ companyId: c.companyId });
          await processor.processExpiredCycles({ companyId: c.companyId });
          // A second, concurrent renewal of the same period returns the existing cycle.
          await prisma.$transaction((tx) =>
            cycles.createNextCycleFromPlan(tx, { companyId: c.companyId, billingPlanId: first.billingPlanId, endsAt: past }),
          );

          const all = await prisma.billingCycle.findMany({ where: { companyId: c.companyId }, orderBy: { startsAt: 'asc' } });
          assert.equal(all.length, 2, 'one expired cycle and exactly one next cycle');
          assert.equal(all[0].status, 'expired');
          assert.equal(all[1].startsAt.getTime(), past.getTime(), 'the next cycle starts when the old one ended');

          const items = await subscriptionItems(prisma as never, c.companyId);
          assert.deepEqual(items.map((i) => i.subscriptionFee), ['10.00', '12.00'], 'each cycle keeps the subscription fixed at its start');
        } finally {
          await c.cleanup();
        }
      },
    },
    {
      name: 'FIN-0211 a client principal sees only its own company billing plan rows (fee rules, plan changes, fee snapshots)',
      run: async () => {
        const meta = await prisma.$queryRaw<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean; policies: number }[]>`
          SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
                 (SELECT count(*)::int FROM pg_policies p WHERE p.tablename = c.relname) AS policies
          FROM pg_class c WHERE c.relname = ANY(${[...BILLING_RLS_TABLES]})`;
        assert.equal(meta.length, BILLING_RLS_TABLES.length, 'every billing table exists');
        for (const m of meta) {
          assert.ok(m.relrowsecurity && m.relforcerowsecurity, `${m.relname} has ENABLE and FORCE`);
          assert.equal(m.policies, 3, `${m.relname} has the three standard policies`);
        }

        const a = await newCompany();
        const b = await newCompany();
        try {
          const ids = [a.companyId, b.companyId];
          for (const companyId of ids) {
            const planId = await activePlanId(companyId);
            await prisma.billingPlanChange.create({
              data: { companyId, billingPlanId: planId, previousPrices: {}, newPrices: {}, warning: 'rls probe' },
            });
            await prisma.orderFeeSnapshot.create({
              data: {
                companyId,
                orderKind: 'oms_order',
                orderId: randomUUID(),
                billingPlanId: planId,
                rule: {},
                weightKg: new Prisma.Decimal(0),
                units: new Prisma.Decimal(0),
                weightSteps: 0,
                unitSteps: 0,
                fulfillmentFee: new Prisma.Decimal(0),
                codFeePercent: new Prisma.Decimal(0),
              },
            });
          }
          const counts = (tx: Prisma.TransactionClient) =>
            Promise.all([
              tx.billingPlanFeeRule.count({ where: { companyId: { in: ids } } }),
              tx.billingPlanChange.count({ where: { companyId: { in: ids } } }),
              tx.orderFeeSnapshot.count({ where: { companyId: { in: ids } } }),
            ]);
          const ownRows = await asBillingRlsProbe('client_admin', a.companyId, (tx) =>
            Promise.all([
              tx.billingPlanFeeRule.findMany({ where: { companyId: { in: ids } }, select: { companyId: true } }),
              tx.billingPlanChange.findMany({ where: { companyId: { in: ids } }, select: { companyId: true } }),
              tx.orderFeeSnapshot.findMany({ where: { companyId: { in: ids } }, select: { companyId: true } }),
            ]),
          );
          assert.deepEqual(ownRows.map((rows) => rows.length), [3, 1, 1], 'the client sees its own rows');
          assert.ok(ownRows.every((rows) => rows.every((r) => r.companyId === a.companyId)), 'and nothing of the other company');
          assert.deepEqual(await asBillingRlsProbe('client_admin', '', counts), [0, 0, 0], 'a client without a company sees nothing');
          assert.deepEqual(await asBillingRlsProbe('finance', '', counts), [6, 2, 2], 'finance staff see every company');
        } finally {
          await a.cleanup();
          await b.cleanup();
        }
      },
    },
    {
      name: 'FIN-0211 without the RLS bypass, viewer and inventory_controller may write fee rows and a client never reads another company',
      run: async () => {
        const role = `m8_rls_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
        const tables = ['order_fee_snapshots', 'billing_plan_changes', 'billing_plan_fee_rules', 'finance_missing_values'];
        const meta = await prisma.$queryRaw<{ rolsuper: boolean; rolbypassrls: boolean }[]>`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`;
        assert.ok(meta.length === 1, 'the suite knows its own database role');
        const a = await newCompany();
        const b = await newCompany();
        try {
          await prisma.$executeRawUnsafe(`CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOBYPASSRLS`);
          for (const t of tables) await prisma.$executeRawUnsafe(`GRANT SELECT, INSERT ON ${t} TO ${role}`);
          const check = await prisma.$queryRawUnsafe<{ rolsuper: boolean; rolbypassrls: boolean }[]>(
            `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = '${role}'`,
          );
          assert.deepEqual(check[0], { rolsuper: false, rolbypassrls: false }, 'the probe role cannot bypass RLS');

          const as = <T>(appRole: string, companyId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>) =>
            prisma.$transaction(async (tx) => {
              await tx.$executeRawUnsafe(`SET LOCAL ROLE ${role}`);
              await tx.$executeRaw`SELECT set_config('app.user_role', ${appRole}, true)`;
              await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyId}, true)`;
              return fn(tx);
            });
          const planOf = { [a.companyId]: await activePlanId(a.companyId), [b.companyId]: await activePlanId(b.companyId) };
          const writeFeeRows = (companyId: string) => async (tx: Prisma.TransactionClient) => {
            // Raw inserts (no RETURNING), the way a dispatch inside the app's tenant context writes them.
            await tx.$executeRaw`
              INSERT INTO order_fee_snapshots (company_id, order_kind, order_id, billing_plan_id, rule, weight_kg, units,
                                               weight_steps, unit_steps, fulfillment_fee, cod_fee_percent)
              VALUES (${companyId}::uuid, 'oms_order', ${randomUUID()}::uuid, ${planOf[companyId]}::uuid, '{}'::jsonb, 0, 0, 0, 0, 0, 0)`;
            await tx.$executeRaw`
              INSERT INTO billing_plan_changes (company_id, billing_plan_id, previous_prices, new_prices, warning)
              VALUES (${companyId}::uuid, ${planOf[companyId]}::uuid, '{}'::jsonb, '{}'::jsonb, 'rls probe')`;
            await tx.$executeRaw`
              INSERT INTO finance_missing_values (company_id, entity_type, entity_id, field, default_value)
              VALUES (${companyId}::uuid, 'rls_probe', ${randomUUID()}::uuid, 'probe', NULL)`;
          };

          // Internal app roles (company setting empty, as setTenantRlsContext does): writes succeed.
          await as('inventory_controller', '', writeFeeRows(a.companyId));
          await as('viewer', '', writeFeeRows(b.companyId));
          assert.equal(await prisma.orderFeeSnapshot.count({ where: { companyId: { in: [a.companyId, b.companyId] } } }), 2);
          assert.equal(await prisma.billingPlanChange.count({ where: { companyId: { in: [a.companyId, b.companyId] } } }), 2);

          // A client of company A reads only company A, in every table.
          const seen = await as('client_admin', a.companyId, async (tx) => {
            const out: Record<string, string[]> = {};
            for (const t of tables) {
              const rows = await tx.$queryRawUnsafe<{ company_id: string }[]>(
                `SELECT DISTINCT company_id::text FROM ${t} WHERE company_id = ANY($1::uuid[])`,
                [a.companyId, b.companyId],
              );
              out[t] = rows.map((r) => r.company_id);
            }
            return out;
          });
          for (const t of tables) assert.deepEqual(seen[t], [a.companyId], `${t}: a client sees only its own company`);

          // ...and cannot write a row for company B.
          await assert.rejects(
            as('client_admin', a.companyId, writeFeeRows(b.companyId)),
            /row-level security/i,
            'a client cannot write another company row',
          );
        } finally {
          await prisma.financeMissingValue.deleteMany({ where: { entityType: 'rls_probe', companyId: { in: [a.companyId, b.companyId] } } });
          await prisma.$executeRawUnsafe(`DO $$ BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN
              EXECUTE 'DROP OWNED BY ${role}';
              EXECUTE 'DROP ROLE ${role}';
            END IF; END $$;`);
          await a.cleanup();
          await b.cleanup();
        }
      },
    },
    {
      name: 'FIN-0062 an active plan without order fee rates is listed once in Needs attention, notifies finance writers and closes when its rates are saved',
      run: async () => {
        const c = await newCompany();
        const started = new Date();
        const planId = await activePlanId(c.companyId);
        try {
          // A plan from before Milestone 8: no fee rule rows.
          await prisma.billingPlanFeeRule.deleteMany({ where: { billingPlanId: planId } });

          assert.equal(await flagPlansWithoutRates(prisma, { planId }), 1, 'listed');
          assert.equal(await flagPlansWithoutRates(prisma, { planId }), 0, 'listed only once');
          const open = await prisma.financeMissingValue.findMany({
            where: { entityType: PLAN_RATES_ENTITY, entityId: planId, field: PLAN_RATES_FIELD, status: 'open' },
          });
          assert.equal(open.length, 1);
          assert.equal(open[0].companyId, c.companyId);
          assert.equal(open[0].reason, 'no_m8_rates');
          const notified = await prisma.notification.count({
            where: { type: 'finance_missing_value', createdAt: { gte: started }, body: { contains: 'billing plan(s)' } },
          });
          assert.ok(notified >= 1, 'finance writers are notified');

          await plans.update(await admin(), planId, { rules: planInput().rules } as never);
          const after = await prisma.financeMissingValue.findUniqueOrThrow({ where: { id: open[0].id } });
          assert.equal(after.status, 'resolved', 'saving the rates closes the marker');
          assert.ok(after.resolvedBy, 'with the admin who saved them');
          assert.equal(await prisma.billingPlanFeeRule.count({ where: { billingPlanId: planId, companyId: c.companyId } }), 3);
          assert.equal(await flagPlansWithoutRates(prisma, { planId }), 0, 'a plan with rates is not listed again');
        } finally {
          await prisma.financeMissingValue.deleteMany({ where: { entityType: PLAN_RATES_ENTITY, entityId: planId } });
          await prisma.notification.deleteMany({
            where: { type: 'finance_missing_value', createdAt: { gte: started }, body: { contains: 'billing plan(s)' } },
          });
          await c.cleanup();
        }
      },
    },
    {
      name: 'FIN-0083 a suspended company keeps accruing its subscription and stays suspended',
      run: async () => {
        const c = await newCompany();
        try {
          const first = await prisma.billingCycle.findFirstOrThrow({ where: { companyId: c.companyId } });
          const past = new Date(Date.now() - 86_400_000);
          await prisma.billingCycle.update({
            where: { id: first.id },
            data: { startsAt: new Date(past.getTime() - 30 * 86_400_000), endsAt: past },
          });
          await prisma.company.update({ where: { id: c.companyId }, data: { status: CompanyStatus.suspended } });

          await processor.processExpiredCycles({ companyId: c.companyId });

          const company = await prisma.company.findUniqueOrThrow({ where: { id: c.companyId } });
          assert.equal(company.status, 'suspended', 'a renewal never lifts a suspension');
          assert.equal(await prisma.billingCycle.count({ where: { companyId: c.companyId } }), 2, 'the next cycle accrues');
        } finally {
          await c.cleanup();
        }
      },
    },
    {
      name: 'FIN-0215 a suspended company cannot create anything but its client billing page stays readable',
      run: async () => {
        const c = await newCompany();
        try {
          await prisma.company.update({ where: { id: c.companyId }, data: { status: CompanyStatus.suspended } });
          await assert.rejects(billingAccess.assertOperationalBilling(c.companyId), (e: { code?: string }) => e.code === 'COMPANY_SUSPENDED');
          const accessView = await billingAccess.getOperationalAccess(c.companyId);
          assert.equal(accessView.operationalAllowed, false);
          assert.equal(accessView.accountStatus, 'suspended');

          const client = { id: randomUUID(), role: 'client_admin', companyId: c.companyId, companyName: 'x', email: null, fullName: 'x', readOnly: true };
          const svc = new ClientBillingService(
            prisma as never,
            plans,
            cycles,
            new BillingInvoicesService(prisma as never, access, null as never, null as never, null as never, null as never),
            billingAccess,
          );
          const summary = await svc.getSummary(client as never);
          assert.equal(summary.accountStatus, 'suspended');
          assert.ok(summary.plan, 'the plan is still visible');
        } finally {
          await c.cleanup();
        }
      },
    },
    {
      name: 'FIN-0069 an active company with an active plan may operate without a current cycle; without a plan it may not',
      run: async () => {
        const c = await newCompany();
        try {
          await prisma.billingCycle.deleteMany({ where: { companyId: c.companyId } });
          await billingAccess.assertOperationalBilling(c.companyId);
          await prisma.billingPlan.updateMany({ where: { companyId: c.companyId }, data: { active: false } });
          await assert.rejects(billingAccess.assertOperationalBilling(c.companyId), (e: { code?: string }) => e.code === 'BILLING_PLAN_REQUIRED');
        } finally {
          await c.cleanup();
        }
      },
    },
    {
      name: 'FIN-0144 the client billing page shows rates, cycle, next billing date and usage, never carrier cost',
      run: async () => {
        const c = await newCompany();
        try {
          const outboundId = await shippedOutbound(c.companyId);
          await prisma.$transaction((tx) => sync.syncFromOutbound(tx, outboundId));
          const client = { id: randomUUID(), role: 'client_admin', companyId: c.companyId, companyName: 'x', email: null, fullName: 'x' };
          const svc = new ClientBillingService(
            prisma as never,
            plans,
            cycles,
            new BillingInvoicesService(prisma as never, access, null as never, null as never, null as never, null as never),
            billingAccess,
          );
          const summary = (await svc.getSummary(client as never)) as Record<string, any>;
          assert.equal(summary.plan.fixedSubscriptionFee.toString(), '10');
          assert.equal(summary.plan.codFeePercent.toString(), '10');
          assert.equal(summary.plan.rules.oms.basePrice, '2.00');
          assert.ok(summary.nextBillingDate, 'next billing date = end of the current cycle');
          const outbound = summary.usage.find((u: { type: string }) => u.type === 'outbound');
          assert.deepEqual(outbound, { type: 'outbound', orders: 1, units: '2', weightKg: '12', fulfillmentFees: '4.00' });
          assert.equal(/carrierCost|margin|rateSnapshot/.test(JSON.stringify(summary)), false);
        } finally {
          await c.cleanup();
        }
      },
    },
  ];
}

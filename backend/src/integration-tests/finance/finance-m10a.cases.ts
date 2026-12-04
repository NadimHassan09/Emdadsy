/**
 * Milestone 10 part A (settlement foundation) cases of the finance database suite. Each case calls
 * the service a real button calls on a throwaway company it creates. Settlements, their lines and
 * settled CODs can never be deleted (D-010, FIN-0098), so the case archives its company instead.
 *
 * Part B (FIN-0094) plugs Milestone 9 eligibility in; here a small test `EligibilitySource` turns an
 * OMS order with an Available COD into an item, with amounts the case controls.
 */
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';

import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma, PrismaClient, UserRole } from '@prisma/client';

import { ClientPrincipal } from '../../common/auth/client-principal.types';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { InvalidStateException } from '../../common/errors/domain-exceptions';
import { CodRecordsService } from '../../modules/cod/cod-records.service';
import { CompaniesService } from '../../modules/companies/companies.service';
import { OmsOrderDeletionService } from '../../modules/oms/oms-order-deletion.service';
import { SETTLEMENT_RLS_TABLES } from '../../modules/finance/finance-rls-tables';
import { ClientSettlementsController } from '../../modules/settlements/client-settlements.controller';
import { EligibilitySource, EligibleItem, EligibleItemRef } from '../../modules/settlements/eligibility-source';
import { SettlementsService } from '../../modules/settlements/settlements.service';

import { seedAdminId } from './finance-fixtures';
import { planInput } from './finance-m8.cases';

type Case = { name: string; run: () => Promise<void> };

type Fees = { fulfillmentFee?: string; shippingFee?: string; codFee?: string; carrierCost?: string };

/** Test eligibility: an OMS order of the company whose COD is Available, with fees the case sets. */
class TestEligibilitySource implements EligibilitySource {
  fees = new Map<string, Fees>();
  gone = new Set<string>();

  constructor(private readonly prisma: PrismaClient) {}

  async list(companyId: string): Promise<EligibleItem[]> {
    const orders = await this.prisma.omsOrder.findMany({ where: { companyId }, select: { id: true } });
    const items = await Promise.all(orders.map((o) => this.resolve(companyId, { sourceType: 'oms_order', sourceId: o.id })));
    return items.filter((i): i is EligibleItem => !!i);
  }

  async resolve(companyId: string, ref: EligibleItemRef): Promise<EligibleItem | null> {
    if (ref.sourceType !== 'oms_order' || this.gone.has(ref.sourceId)) return null;
    const order = await this.prisma.omsOrder.findFirst({
      where: { id: ref.sourceId, companyId },
      include: { codRecord: { include: { adjustments: { select: { amount: true } } } } },
    });
    const cod = order?.codRecord;
    if (!order || !cod || cod.status !== 'available') return null;
    const current = cod.adjustments.reduce((s, a) => s.plus(a.amount), cod.originalAmount);
    const f = this.fees.get(order.id) ?? {};
    return {
      ...ref,
      lineType: 'oms_order',
      companyId,
      description: `Order ${order.orderNumber}`,
      occurredAt: cod.availableAt ?? new Date(),
      codRecordId: cod.id,
      codAmount: current.toFixed(2),
      fulfillmentFee: f.fulfillmentFee ?? '1',
      shippingFee: f.shippingFee ?? '3',
      codFee: f.codFee ?? '1',
      carrierCost: f.carrierCost ?? '2',
      ruleSnapshot: { test: true, fees: { fulfillment: f.fulfillmentFee ?? '1', codFeePercent: 10 } },
    };
  }
}

/** The settlement fixtures shared by the Milestone 10 and 11 cases. */
export function settlementFixtures(prisma: PrismaClient) {
  const access = new CompanyAccessService(prisma as never);
  const companies = new CompaniesService(prisma as never, access, null as never, null as never);
  const source = new TestEligibilitySource(prisma);
  const settlements = new SettlementsService(prisma as never, access, source);
  const cod = new CodRecordsService(
    prisma as never,
    access,
    { emitCodUpdated: () => undefined } as never,
    {} as never,
    { get: () => undefined } as never,
  );
  const client = new ClientSettlementsController(prisma as never);
  const realtime = { emitOmsOrderEvent: () => undefined, emitAuditLogCreated: () => undefined } as never;
  const deletion = new OmsOrderDeletionService(prisma as never, access, new AuditLogService(prisma as never, realtime), realtime);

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

  /** Runs `fn` with the switch on (the default is off), restoring it afterwards. */
  async function switchOn<T>(fn: () => Promise<T>, value = 'true'): Promise<T> {
    const before = process.env.FINANCE_SETTLEMENTS_ENABLED;
    process.env.FINANCE_SETTLEMENTS_ENABLED = value;
    try {
      return await fn();
    } finally {
      if (before === undefined) delete process.env.FINANCE_SETTLEMENTS_ENABLED;
      else process.env.FINANCE_SETTLEMENTS_ENABLED = before;
    }
  }

  async function newCompany() {
    const tag = randomUUID().slice(0, 8);
    const company = await companies.create(
      { name: `Finance M10 ${tag}`, contactEmail: `m10-${tag}@emdad.example`, country: 'Syria', city: 'Damascus', plan: planInput() } as never,
      await admin(),
    );
    const archive = async () => {
      await prisma.billingPlan.updateMany({ where: { companyId: company.id }, data: { active: false } });
      await prisma.company.update({ where: { id: company.id }, data: { status: 'archived' } });
    };
    return { companyId: company.id as string, archive };
  }

  /** A delivered COD order of the company whose COD is Available. */
  async function availableCodOrder(companyId: string, amount = '10.00') {
    const createdBy = await seedAdminId(prisma);
    const tag = randomUUID().slice(0, 8);
    const value = new Prisma.Decimal(amount);
    const order = await prisma.omsOrder.create({
      data: {
        companyId,
        status: 'delivered',
        requiredShipDate: new Date(),
        deliveredAt: new Date(),
        paymentMethod: 'COD',
        codAmount: value,
        currency: 'USD',
        codStatus: 'collected',
        codGenerationStatus: 'ok',
        clientReference: `M10-${tag}`,
        createdBy,
        shippingFee: new Prisma.Decimal('3'),
      },
      select: { id: true },
    });
    const rec = await prisma.codRecord.create({
      data: {
        companyId,
        omsOrderId: order.id,
        originalAmount: value,
        currency: 'USD',
        status: 'available',
        availableAt: new Date(),
        accountAmount: value,
        createdBy,
      },
      select: { id: true },
    });
    return { orderId: order.id, codRecordId: rec.id, ref: { sourceType: 'oms_order' as const, sourceId: order.id } };
  }

  async function auditCount(action: string, resourceId: string): Promise<number> {
    const rows = await prisma.$queryRaw<{ n: bigint }[]>`SELECT COUNT(*)::bigint AS n FROM audit_logs WHERE action = ${action} AND resource_id = ${resourceId}::uuid`;
    return Number(rows[0]?.n ?? 0);
  }

  function clientOf(companyId: string): ClientPrincipal {
    return { id: randomUUID(), email: null, fullName: 'Client', role: 'client_admin', companyId, companyName: 'C' };
  }

  /** Reads as a role without BYPASSRLS (the FIN-0211 probe), with the app's tenant settings. */
  async function asRlsProbe<T>(role: string, companyId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>) {
    await prisma.$executeRawUnsafe(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'finance_rls_probe') THEN
        CREATE ROLE finance_rls_probe NOLOGIN NOBYPASSRLS;
      END IF; END $$;`);
    for (const t of SETTLEMENT_RLS_TABLES) await prisma.$executeRawUnsafe(`GRANT SELECT ON ${t} TO finance_rls_probe`);
    return prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL ROLE finance_rls_probe');
      await tx.$executeRaw`SELECT set_config('app.user_role', ${role}, true)`;
      await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyId}, true)`;
      return fn(tx);
    });
  }

  /** A Settled settlement with one COD line, ready for the lock cases. */
  async function settledWithCod() {
    const c = await newCompany();
    const o = await availableCodOrder(c.companyId);
    const user = await admin();
    const s = await settlements.createDraft(user, { companyId: c.companyId });
    await settlements.addItems(user, s.id, [o.ref]);
    await settlements.issue(user, s.id);
    const done = await settlements.settle(user, s.id, { paymentReference: `TRX-${randomUUID().slice(0, 6)}` });
    return { c, o, s: done, user };
  }

  return { access, companies, source, settlements, cod, client, deletion, admin, switchOn, newCompany, availableCodOrder, auditCount, clientOf, asRlsProbe, settledWithCod };
}

export function m10aCases(prisma: PrismaClient): Case[] {
  const { access, companies, source, settlements, cod, client, deletion, admin, switchOn, newCompany, availableCodOrder, auditCount, clientOf, asRlsProbe, settledWithCod } = settlementFixtures(prisma);

  return [
    {
      name: 'FIN-0212 with the switch off every settlement action answers 404 and writes nothing; on, it works',
      run: async () => {
        const c = await newCompany();
        try {
          const user = await admin();
          const before = await prisma.settlement.count({ where: { companyId: c.companyId } });
          await switchOn(async () => {
            await assert.rejects(settlements.createDraft(user, { companyId: c.companyId }), NotFoundException);
            await assert.rejects(settlements.list(user, {}), NotFoundException);
          }, 'false');
          delete process.env.FINANCE_SETTLEMENTS_ENABLED;
          await assert.rejects(settlements.createDraft(user, { companyId: c.companyId }), NotFoundException);
          assert.equal(await prisma.settlement.count({ where: { companyId: c.companyId } }), before);
          await switchOn(async () => {
            const s = await settlements.createDraft(user, { companyId: c.companyId });
            assert.match(String(s.number), /^STL-\d{4}-\d{5,}$/);
            assert.equal(s.status, 'draft');
          });
        } finally {
          await c.archive();
        }
      },
    },
    {
      name: 'FIN-0092 a draft keeps each line with its amounts and rule snapshot; RLS shows a client only its own settlements',
      run: () =>
        switchOn(async () => {
          const a = await newCompany();
          const b = await newCompany();
          try {
            const user = await admin();
            const o = await availableCodOrder(a.companyId);
            const s = await settlements.createDraft(user, { companyId: a.companyId });
            const d = await settlements.addItems(user, s.id, [o.ref]);
            assert.equal(d.lines.length, 1);
            const line = await prisma.settlementLine.findFirstOrThrow({ where: { settlementId: s.id } });
            assert.equal(line.codRecordId, o.codRecordId);
            assert.equal(line.net.toFixed(2), '5.00');
            assert.equal(line.carrierCost?.toFixed(2), '2.00');
            assert.deepEqual((line.ruleSnapshot as { test: boolean }).test, true);
            assert.equal(await auditCount('finance.settlement.created', s.id), 1);

            const own = await asRlsProbe('client_admin', a.companyId, (tx) => tx.settlement.count({ where: { id: s.id } }));
            const other = await asRlsProbe('client_admin', b.companyId, (tx) => tx.settlement.count({ where: { id: s.id } }));
            const otherLines = await asRlsProbe('client_admin', b.companyId, (tx) => tx.settlementLine.count({ where: { settlementId: s.id } }));
            const viewer = await asRlsProbe('viewer', '', (tx) => tx.settlementEvent.count({ where: { settlementId: s.id } }));
            assert.equal(own, 1);
            assert.equal(other, 0, "a client never reads another company's settlement");
            assert.equal(otherLines, 0);
            assert.ok(viewer >= 2, 'an internal viewer reads the history');
          } finally {
            await a.archive();
            await b.archive();
          }
        }),
    },
    {
      name: 'FIN-0093 an item is on at most one active line: a second settlement is refused, even when both add at once',
      run: () =>
        switchOn(async () => {
          const c = await newCompany();
          try {
            const user = await admin();
            const o = await availableCodOrder(c.companyId);
            const s1 = await settlements.createDraft(user, { companyId: c.companyId });
            const s2 = await settlements.createDraft(user, { companyId: c.companyId });
            await settlements.addItems(user, s1.id, [o.ref]);
            await assert.rejects(settlements.addItems(user, s2.id, [o.ref]), ConflictException);

            const o2 = await availableCodOrder(c.companyId);
            const s3 = await settlements.createDraft(user, { companyId: c.companyId });
            const results = await Promise.allSettled([
              settlements.addItems(user, s2.id, [o2.ref]),
              settlements.addItems(user, s3.id, [o2.ref]),
            ]);
            assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1, 'exactly one wins');
            const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
            assert.ok(lost.reason instanceof ConflictException);
            assert.equal(await prisma.settlementLine.count({ where: { sourceId: o2.orderId, removedAt: null } }), 1);
          } finally {
            await c.archive();
          }
        }),
    },
    {
      name: 'FIN-0095 removing a line frees its item for another settlement; on an Issued settlement it needs a reason',
      run: () =>
        switchOn(async () => {
          const c = await newCompany();
          try {
            const user = await admin();
            const o = await availableCodOrder(c.companyId);
            const o2 = await availableCodOrder(c.companyId);
            const s1 = await settlements.createDraft(user, { companyId: c.companyId });
            const d = await settlements.addItems(user, s1.id, [o.ref, o2.ref]);
            assert.equal(d.net, '10.00');
            const removed = await settlements.removeLine(user, s1.id, d.lines[0].id as string);
            assert.equal(removed.net, '5.00', 'totals follow the active lines');
            const s2 = await settlements.createDraft(user, { companyId: c.companyId });
            await settlements.addItems(user, s2.id, [o.ref]);

            await settlements.issue(user, s1.id);
            const l2 = d.lines[1].id as string;
            await assert.rejects(settlements.removeLine(user, s1.id, l2), /reason/);
            const after = await settlements.removeLine(user, s1.id, l2, 'client asked to wait');
            const ev = after.events.find((e) => e.action === 'line_removed' && e.lineId === l2);
            assert.equal(ev?.reason, 'client asked to wait');
          } finally {
            await c.archive();
          }
        }),
    },
    {
      name: 'FIN-0096 a custom line always has a reason and its sign decides who owes whom',
      run: () =>
        switchOn(async () => {
          const c = await newCompany();
          try {
            const user = await admin();
            const s = await settlements.createDraft(user, { companyId: c.companyId });
            await assert.rejects(settlements.addCustomLine(user, s.id, { description: 'Gift', amount: '5', reason: '' }), /reason/);
            await assert.rejects(settlements.addCustomLine(user, s.id, { description: 'Zero', amount: '0', reason: 'none' }), /cannot be 0/);
            let d = await settlements.addCustomLine(user, s.id, { description: 'Compensation', amount: '12.50', reason: 'lost parcel' });
            assert.equal(d.net, '12.50');
            assert.equal(d.adminAmount, '-12.50');
            assert.equal(d.whoOwes, 'emdad_owes_client');
            d = await settlements.addCustomLine(user, s.id, { description: 'Storage', amount: '-20', reason: 'extra pallets' });
            assert.equal(d.net, '-7.50');
            assert.equal(d.whoOwes, 'client_owes_emdad');
            assert.equal(d.adjustmentsTotal, '-7.50');
          } finally {
            await c.archive();
          }
        }),
    },
    {
      name: 'FIN-0097 the worked example: ten $10 CODs less $60 of charges pay the client $40',
      run: () =>
        switchOn(async () => {
          const c = await newCompany();
          try {
            const user = await admin();
            const s = await settlements.createDraft(user, { companyId: c.companyId });
            const refs = [];
            for (let i = 0; i < 10; i++) refs.push((await availableCodOrder(c.companyId)).ref);
            await settlements.addItems(user, s.id, refs);
            const d = await settlements.addCustomLine(user, s.id, { description: 'Subscription', amount: '-10', reason: 'monthly subscription' });
            assert.equal(d.codTotal, '100.00');
            assert.equal(d.chargesTotal, '50.00');
            assert.equal(d.net, '40.00');
            assert.equal(d.adminAmount, '-40.00');
          } finally {
            await c.archive();
          }
        }),
    },
    {
      name: 'FIN-0098 Draft -> Issued -> Settled; a Settled settlement and its lines never change, even in SQL',
      run: () =>
        switchOn(async () => {
          const { c, s, user } = await settledWithCod();
          try {
            assert.equal(s.status, 'settled');
            assert.ok(s.paymentReference);
            await assert.rejects(settlements.addCustomLine(user, s.id, { description: 'x', amount: '1', reason: 'late fix' }), InvalidStateException);
            await assert.rejects(settlements.cancel(user, s.id, 'try again'), InvalidStateException);
            await assert.rejects(prisma.$executeRaw`UPDATE settlements SET notes = 'x' WHERE id = ${s.id}::uuid`, /cannot change/);
            await assert.rejects(prisma.$executeRaw`UPDATE settlement_lines SET description = 'x' WHERE settlement_id = ${s.id}::uuid`, /cannot change/);
            await assert.rejects(prisma.$executeRaw`DELETE FROM settlements WHERE id = ${s.id}::uuid`, /never deleted/);
            await assert.rejects(prisma.$executeRaw`DELETE FROM settlement_lines WHERE settlement_id = ${s.id}::uuid`, /never deleted/);
            assert.equal(await auditCount('finance.settlement.status_changed', s.id), 2);

            const d = await settlements.createDraft(user, { companyId: c.companyId });
            await assert.rejects(settlements.settle(user, d.id, { paymentReference: 'TRX-1' }), /Only an Issued/);
            await assert.rejects(settlements.issue(user, d.id), /at least one line/);
            await assert.rejects(prisma.$executeRaw`UPDATE settlements SET status = 'settled', payment_reference = 'x', settled_at = now() WHERE id = ${d.id}::uuid`, /cannot move/);
          } finally {
            await c.archive();
          }
        }),
    },
    {
      name: 'FIN-0105 settling settles and locks its CODs; no COD path changes them afterwards',
      run: () =>
        switchOn(async () => {
          const { c, o, s, user } = await settledWithCod();
          try {
            const rec = await prisma.codRecord.findUniqueOrThrow({ where: { id: o.codRecordId } });
            assert.equal(rec.status, 'settled');
            assert.equal(rec.settlementId, s.id);
            assert.ok(rec.settledAt);
            const order = await prisma.omsOrder.findUniqueOrThrow({ where: { id: o.orderId }, select: { codStatus: true } });
            assert.notEqual(order.codStatus, 'collected', 'the order follows its settled COD');

            await assert.rejects(cod.setStatus(o.codRecordId, user, 'pending'));
            await assert.rejects(cod.addManualAdjustment(o.codRecordId, user, { amount: 1, reason: 'late change' } as never));
            await assert.rejects(prisma.$executeRaw`UPDATE cod_records SET status = 'available' WHERE id = ${o.codRecordId}::uuid`, /settled and cannot change/);
            await assert.rejects(prisma.$executeRaw`UPDATE cod_records SET original_amount = 1 WHERE id = ${o.codRecordId}::uuid`, /settled and cannot change/);
            await assert.rejects(
              prisma.$executeRaw`INSERT INTO cod_adjustments (id, cod_record_id, amount, reason, created_by) VALUES (gen_random_uuid(), ${o.codRecordId}::uuid, 1, 'sql', ${await seedAdminId(prisma)}::uuid)`,
              /settled and cannot change/,
            );
            await assert.rejects(prisma.$executeRaw`DELETE FROM cod_records WHERE id = ${o.codRecordId}::uuid`, /cannot be deleted|violates/);

            const o2 = await availableCodOrder(c.companyId);
            await assert.rejects(
              prisma.$executeRaw`UPDATE cod_records SET status = 'settled' WHERE id = ${o2.codRecordId}::uuid`,
              /only through its Settled settlement/,
            );
          } finally {
            await c.archive();
          }
        }),
    },
    {
      name: 'FIN-0106 Available -> Pending is refused while the COD is on a Draft or Issued settlement; after removal it works',
      run: () =>
        switchOn(async () => {
          const c = await newCompany();
          try {
            const user = await admin();
            const o = await availableCodOrder(c.companyId);
            const s = await settlements.createDraft(user, { companyId: c.companyId });
            const d = await settlements.addItems(user, s.id, [o.ref]);
            await assert.rejects(cod.setStatus(o.codRecordId, user, 'pending'), new RegExp(String(s.number)));
            assert.equal((await prisma.codRecord.findUniqueOrThrow({ where: { id: o.codRecordId } })).status, 'available');
            await settlements.removeLine(user, s.id, d.lines[0].id as string);
            await cod.setStatus(o.codRecordId, user, 'pending');
            assert.equal((await prisma.codRecord.findUniqueOrThrow({ where: { id: o.codRecordId } })).status, 'pending');
          } finally {
            await c.archive();
          }
        }),
    },
    {
      name: 'FIN-0104 a source change refreshes a Draft line, flags an Issued line until applied with a reason, and a COD correction waits (Q-04)',
      run: () =>
        switchOn(async () => {
          const c = await newCompany();
          try {
            const user = await admin();
            const o = await availableCodOrder(c.companyId);
            const s = await settlements.createDraft(user, { companyId: c.companyId });
            const d = await settlements.addItems(user, s.id, [o.ref]);
            const lineId = d.lines[0].id as string;

            // Draft: a COD correction is allowed and the line follows it.
            await cod.addManualAdjustment(o.codRecordId, user, { amount: 2, reason: 'counted again' } as never);
            let r = await settlements.refresh(user, s.id);
            assert.equal(r.lines[0].codAmount, '12.00');
            assert.equal(r.net, '7.00');

            await settlements.issue(user, s.id);
            // Issued: a COD correction is refused, a source change only flags the line.
            await assert.rejects(
              cod.addManualAdjustment(o.codRecordId, user, { amount: 1, reason: 'again' } as never),
              new RegExp(String(s.number)),
            );
            source.fees.set(o.orderId, { fulfillmentFee: '2' });
            r = await settlements.refresh(user, s.id);
            assert.equal(r.net, '7.00', 'an Issued settlement does not change by itself');
            assert.ok(r.lines[0].sourceChangedAt, 'the line is flagged');
            await assert.rejects(settlements.settle(user, s.id, { paymentReference: 'TRX-2' }), /need review/);
            await assert.rejects(settlements.applySourceChange(user, s.id, lineId, ''), /reason/);
            r = await settlements.applySourceChange(user, s.id, lineId, 'fee corrected by ops');
            assert.equal(r.net, '6.00');
            assert.equal(r.lines[0].sourceChangedAt, null);

            source.gone.add(o.orderId);
            await assert.rejects(settlements.settle(user, s.id, { paymentReference: 'TRX-3' }), /need review/);
            source.gone.delete(o.orderId);
            const done = await settlements.settle(user, s.id, { paymentReference: 'TRX-3' });
            assert.equal(done.status, 'settled');
          } finally {
            source.fees.clear();
            await c.archive();
          }
        }),
    },
    {
      name: 'FIN-0214 the shipping fee of an order line is edited on a Draft or Issued settlement with a reason; the order and audit follow',
      run: () =>
        switchOn(async () => {
          const c = await newCompany();
          try {
            const user = await admin();
            const o = await availableCodOrder(c.companyId);
            const s = await settlements.createDraft(user, { companyId: c.companyId });
            const d = await settlements.addItems(user, s.id, [o.ref]);
            const lineId = d.lines[0].id as string;
            await assert.rejects(settlements.editShippingFee(user, s.id, lineId, { shippingFee: '5', reason: '' }), /reason/);
            let r = await settlements.editShippingFee(user, s.id, lineId, { shippingFee: '5', reason: 'remote area' });
            assert.equal(r.lines[0].shippingFee, '5.00');
            assert.equal(r.lines[0].margin, '3.00');
            assert.equal(r.net, '3.00');
            const order = await prisma.omsOrder.findUniqueOrThrow({ where: { id: o.orderId }, select: { shippingFee: true, clientShippingRateBreakdown: true } });
            assert.equal(order.shippingFee?.toFixed(2), '5.00');
            assert.equal((order.clientShippingRateBreakdown as { manualOverride: boolean }).manualOverride, true);
            assert.equal(await auditCount('finance.shipping_fee.adjusted', o.orderId), 1);
            r = await settlements.refresh(user, s.id);
            assert.equal(r.lines[0].shippingFee, '5.00', 'a refresh keeps the edited fee');
            await settlements.issue(user, s.id);
            r = await settlements.editShippingFee(user, s.id, lineId, { shippingFee: '4', reason: 'agreed discount' });
            assert.equal(r.net, '4.00');
            await settlements.settle(user, s.id, { paymentReference: 'TRX-4' });
            await assert.rejects(settlements.editShippingFee(user, s.id, lineId, { shippingFee: '1', reason: 'too late' }), InvalidStateException);
          } finally {
            await c.archive();
          }
        }),
    },
    {
      name: 'FIN-0100 cancelling an Issued settlement needs a reason and frees its lines; a cancelled settlement never changes',
      run: () =>
        switchOn(async () => {
          const c = await newCompany();
          try {
            const user = await admin();
            const o = await availableCodOrder(c.companyId);
            const s = await settlements.createDraft(user, { companyId: c.companyId });
            await settlements.addItems(user, s.id, [o.ref]);
            await settlements.issue(user, s.id);
            await assert.rejects(settlements.cancel(user, s.id, ''), /reason/);
            const x = await settlements.cancel(user, s.id, 'wrong period');
            assert.equal(x.status, 'cancelled');
            assert.equal(x.net, '0.00');
            const s2 = await settlements.createDraft(user, { companyId: c.companyId });
            await settlements.addItems(user, s2.id, [o.ref]);
            await assert.rejects(settlements.addCustomLine(user, s.id, { description: 'x', amount: '1', reason: 'late fix' }), /cancelled/);
          } finally {
            await c.archive();
          }
        }),
    },
    {
      name: 'FIN-0099 a mistake in a Settled settlement is corrected by a linked line in the next one, with a reason',
      run: () =>
        switchOn(async () => {
          const { c, s, user } = await settledWithCod();
          try {
            const original = s.lines[0].id as string;
            const next = await settlements.createDraft(user, { companyId: c.companyId });
            await assert.rejects(settlements.addCorrectionLine(user, next.id, { correctsLineId: original, amount: '-1', reason: '' }), /reason/);
            const d = await settlements.addCorrectionLine(user, next.id, { correctsLineId: original, amount: '-1.50', reason: 'shipping undercharged' });
            assert.equal(d.lines[0].lineType, 'correction');
            assert.equal(d.lines[0].correctsLineId, original);
            assert.equal(d.net, '-1.50');
            const other = await settlements.createDraft(user, { companyId: c.companyId });
            const dl = await settlements.addCustomLine(user, other.id, { description: 'x', amount: '1', reason: 'test line' });
            await assert.rejects(
              settlements.addCorrectionLine(user, next.id, { correctsLineId: dl.lines[0].id as string, amount: '1', reason: 'not settled' }),
              /Only a line of a Settled settlement/,
            );
          } finally {
            await c.archive();
          }
        }),
    },
    {
      name: 'FIN-0092 an order that was ever on a settlement line, even a removed one, cannot be deleted permanently (D-041)',
      run: () =>
        switchOn(async () => {
          const c = await newCompany();
          try {
            const user = await admin();
            const o = await availableCodOrder(c.companyId);
            const s = await settlements.createDraft(user, { companyId: c.companyId });
            const d = await settlements.addItems(user, s.id, [o.ref]);
            await settlements.removeLine(user, s.id, d.lines[0].id as string);
            await prisma.omsOrder.update({ where: { id: o.orderId }, data: { status: 'cancelled' } });
            const check = await deletion.check(o.orderId, user);
            assert.equal(check.deletable, false);
            assert.ok(check.blockers.some((b) => b.code === 'on_invoice_or_settlement'));
            await assert.rejects(deletion.deletePermanently(o.orderId, user, 'duplicate order'), /settlement/);
            assert.equal(await prisma.omsOrder.count({ where: { id: o.orderId } }), 1);
          } finally {
            await c.archive();
          }
        }),
    },
    {
      name: 'FIN-0102 the client sees its settlement from Issued on, with its own sign and history, never a Draft or internal fields',
      run: () =>
        switchOn(async () => {
          const c = await newCompany();
          try {
            const user = await admin();
            const o = await availableCodOrder(c.companyId);
            const s = await settlements.createDraft(user, { companyId: c.companyId });
            await settlements.addItems(user, s.id, [o.ref]);
            const me = clientOf(c.companyId);
            assert.equal((await client.list(me)).items.length, 0, 'a Draft is not visible');
            await assert.rejects(client.get(me, s.id), NotFoundException);
            await settlements.issue(user, s.id);
            await settlements.addCustomLine(user, s.id, { description: 'Gift', amount: '1', reason: 'goodwill' });
            const v = await client.get(me, s.id);
            assert.equal(v.net, '6.00');
            assert.equal(v.whoOwes, 'emdad_owes_client');
            assert.ok(v.events.some((e) => e.action === 'custom_line_added' && e.reason === 'goodwill'));
            assert.ok(!v.events.some((e) => e.action === 'created'), 'draft history stays internal');
            const line = v.lines[0] as Record<string, unknown>;
            assert.ok(!('carrierCost' in line) && !('ruleSnapshot' in line) && !('createdBy' in line));
            const stranger = clientOf((await newCompany()).companyId);
            await assert.rejects(client.get(stranger, s.id), NotFoundException);
          } finally {
            await c.archive();
          }
        }),
    },
  ];
}

/**
 * Milestone 5 database cases: shipping fee and carrier cost (FIN-0024, FIN-0031, FIN-0032, FIN-0036,
 * FIN-0037, FIN-0039, FIN-0213). Run by finance.integration.ts.
 *
 * Most cases run inside one transaction that is rolled back at the end, so the global Shipping Fee
 * Rates settings and groups they change are never left changed. Cases that go through a service
 * opening its own transaction remove their rows in `finally`.
 */
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';

import { Prisma, PrismaClient } from '@prisma/client';

import { OmsOrderEventsService } from '../../modules/oms/oms-order-events.service';
import { OmsOrdersService } from '../../modules/oms/oms-orders.service';
import { OmsOutboundSyncService } from '../../modules/oms/oms-outbound-sync.service';
import {
  CARRIER_COST_FIELD,
  applyCarrierCostEvent,
  setCarrierCostRate,
  setManualCarrierCost,
} from '../../modules/shipping/carrier-cost.store';
import { SHIPPING_FEE_FIELD, ShippingFeeService } from '../../modules/shipping/shipping-fee.service';
import { locationKey } from '../../modules/shipping/shipping-fee.locations';

import { FINANCE_TEST_COMPANY_ID, seedAdminId } from './finance-fixtures';

type Tx = Prisma.TransactionClient;
const ROLLBACK = new Error('finance-m5 rollback');
const DAMASCUS = { level: 'governorate' as const, governorate: 'دمشق', cityRegion: null, townNeighborhood: null };

export function m5Cases(prisma: PrismaClient) {
  const fees = new ShippingFeeService(prisma as never);

  /** Runs `fn` in a transaction that is always rolled back. */
  async function rolledBack(fn: (tx: Tx) => Promise<void>) {
    try {
      await prisma.$transaction(
        async (tx) => {
          await fn(tx);
          throw ROLLBACK;
        },
        { timeout: 60_000 },
      );
    } catch (e) {
      if (e !== ROLLBACK) throw e;
    }
  }

  async function settings(tx: Tx, values: { base: string | null; step: string | null; charge: string | null }) {
    const data = {
      currency: 'USD',
      baseWeightKg: values.base,
      incrementKg: values.step,
      incrementCharge: values.charge,
    };
    await tx.shippingFeeSettings.upsert({ where: { id: 'default' }, create: { id: 'default', ...data }, update: data });
  }

  async function damascusGroup(tx: Tx, baseRate = '3') {
    return tx.shippingFeeGroup.create({
      data: {
        companyId: FINANCE_TEST_COMPANY_ID,
        nameAr: `M5 ${randomUUID().slice(0, 6)}`,
        areaCategory: 'region',
        baseRate: new Prisma.Decimal(baseRate),
        locations: {
          create: [{ companyId: FINANCE_TEST_COMPANY_ID, locationKey: locationKey(DAMASCUS), level: 'governorate', governorate: 'دمشق' }],
        },
      },
    });
  }

  /** An OMS order with one 2 kg line, linked to an outbound order (status `picking`). */
  async function order(
    db: Tx | PrismaClient,
    opts: { city?: string; currency?: string; weightKg?: string | null; withShipment?: boolean } = {},
  ) {
    const createdBy = await seedAdminId(prisma);
    const tag = randomUUID().slice(0, 8);
    const product = await db.product.create({
      data: {
        companyId: FINANCE_TEST_COMPANY_ID,
        name: `M5 product ${tag}`,
        sku: `M5-${tag}`,
        weightKg: opts.weightKg === null ? null : new Prisma.Decimal(opts.weightKg ?? '2'),
      },
    });
    const outbound = await db.outboundOrder.create({
      data: {
        companyId: FINANCE_TEST_COMPANY_ID,
        destinationAddress: 'دمشق',
        requiredShipDate: new Date(),
        createdBy,
        status: 'picking',
      },
    });
    const amount = new Prisma.Decimal('20');
    const row = await db.omsOrder.create({
      data: {
        companyId: FINANCE_TEST_COMPANY_ID,
        status: 'picking',
        requiredShipDate: new Date(),
        paymentMethod: 'COD',
        codAmount: amount,
        currency: opts.currency ?? 'USD',
        city: opts.city ?? 'دمشق',
        district: 'دمشق',
        addressLine1: 'حي الروضة - دمشق',
        clientReference: `M5-${tag}`,
        createdBy,
        outboundOrderId: outbound.id,
        lines: {
          create: [{ productId: product.id, requestedQuantity: new Prisma.Decimal(1), lineNumber: 1, unitPrice: amount, lineTotal: amount }],
        },
      },
    });
    let shipmentId: string | null = null;
    if (opts.withShipment) {
      const code = `M5_TEST_${tag}`;
      const provider = await db.shippingProvider.create({ data: { code, name: code } });
      const shipment = await db.carrierShipment.create({
        data: { outboundOrderId: outbound.id, providerId: provider.id, providerCode: code, externalAwb: `AWB-${tag}` },
      });
      shipmentId = shipment.id;
    }
    return {
      id: row.id,
      outboundId: outbound.id,
      productId: product.id,
      shipmentId,
      cleanup: async () => {
        await prisma.financeMissingValue.deleteMany({ where: { entityId: row.id } });
        await prisma.omsOrder.deleteMany({ where: { id: row.id } });
        await prisma.outboundOrder.deleteMany({ where: { id: outbound.id } });
        await prisma.product.deleteMany({ where: { id: product.id } });
        if (shipmentId) await prisma.shippingProvider.deleteMany({ where: { code: `M5_TEST_${tag}` } });
      },
    };
  }

  const marker = (db: Tx | PrismaClient, entityId: string, field: string) =>
    db.financeMissingValue.findFirst({ where: { entityType: 'oms_order', entityId, field }, orderBy: { createdAt: 'desc' } });

  async function admin() {
    return {
      id: await seedAdminId(prisma),
      role: 'super_admin',
      companyId: null,
      tenantScope: 'all' as const,
      authorizedCompanyIds: [],
      email: 'finance-suite@emdad.example',
    } as never;
  }

  function outboundSync() {
    return new OmsOutboundSyncService(
      prisma as never,
      new OmsOrderEventsService(prisma as never),
      {} as never,
      undefined,
      fees,
    );
  }

  // ---------------------------------------------------------------------------------- cases

  async function incompleteSettingsNeverBlock() {
    await rolledBack(async (tx) => {
      await settings(tx, { base: null, step: null, charge: null });
      await damascusGroup(tx);
      const o = await order(tx);
      // Approve (not fixed) and leaving the warehouse (fixed): neither throws.
      const atApprove = await fees.syncClientRate(tx, o.id, { lock: false });
      const atDispatch = await fees.syncClientRate(tx, o.id, { lock: true });
      assert.deepEqual([atApprove.applied, atDispatch.applied], [false, false]);
      assert.equal(atDispatch.reason, 'weight_settings_incomplete');
      const row = await tx.omsOrder.findUniqueOrThrow({ where: { id: o.id } });
      assert.equal(row.shippingFee?.toFixed(2), '0.00', 'safe default fee 0');
      const m = await marker(tx, o.id, SHIPPING_FEE_FIELD);
      assert.ok(m, 'the order is listed on Needs attention');
      assert.equal(m.status, 'open');
      assert.equal(m.reason, 'weight_settings_incomplete');
      assert.equal(m.defaultValue, '0');
      const notified = await tx.notification.count({ where: { referenceId: m.id } });
      assert.ok(notified > 0, 'finance staff are notified');
      const markers = await tx.financeMissingValue.count({ where: { entityId: o.id, field: SHIPPING_FEE_FIELD } });
      assert.equal(markers, 1, 'flagged once, however often the step runs');
    });
  }

  async function everySkipReasonRecorded() {
    await rolledBack(async (tx) => {
      await settings(tx, { base: '10', step: '5', charge: '1' });
      await damascusGroup(tx);
      const reasons: Array<[string, Parameters<typeof order>[1]]> = [
        ['no_rate', { city: 'حلب' }],
        ['missing_weight', { weightKg: null }],
        ['currency_mismatch', { currency: 'SYP' }],
      ];
      for (const [reason, opts] of reasons) {
        const o = await order(tx, opts);
        const res = await fees.syncClientRate(tx, o.id, { lock: false });
        assert.equal(res.reason, reason);
        const m = await marker(tx, o.id, SHIPPING_FEE_FIELD);
        assert.equal(m?.reason, reason, `${reason} is stored on the order marker`);
      }
      await tx.shippingFeeGroup.updateMany({ data: { active: false } });
      const none = await order(tx);
      assert.equal((await fees.syncClientRate(tx, none.id, { lock: false })).reason, 'no_configuration');
      assert.equal((await marker(tx, none.id, SHIPPING_FEE_FIELD))?.reason, 'no_configuration');
      await settings(tx, { base: null, step: null, charge: null });
      await tx.shippingFeeGroup.updateMany({ where: { companyId: FINANCE_TEST_COMPANY_ID }, data: { active: true } });
      const inc = await order(tx);
      assert.equal((await fees.syncClientRate(tx, inc.id, { lock: false })).reason, 'weight_settings_incomplete');
      assert.equal((await marker(tx, inc.id, SHIPPING_FEE_FIELD))?.reason, 'weight_settings_incomplete');
    });
  }

  async function feeFixedWhenLeavingWarehouse() {
    await rolledBack(async (tx) => {
      await settings(tx, { base: '10', step: '5', charge: '1' });
      const group = await damascusGroup(tx, '3');
      const o = await order(tx);
      await fees.syncClientRate(tx, o.id, { lock: false });
      const fee = async () => (await tx.omsOrder.findUniqueOrThrow({ where: { id: o.id } })).shippingFee?.toFixed(2);
      assert.equal(await fee(), '3.00');

      // Before the order leaves the warehouse a change is recalculated.
      await tx.shippingFeeGroup.update({ where: { id: group.id }, data: { baseRate: new Prisma.Decimal('4') } });
      await fees.syncClientRate(tx, o.id, { lock: false });
      assert.equal(await fee(), '4.00');

      // Leaving the warehouse (outbound shipped) fixes it.
      await tx.outboundOrder.update({ where: { id: o.outboundId }, data: { status: 'shipped', shippedAt: new Date() } });
      await outboundSync().syncFromOutbound(tx, o.outboundId);
      const fixed = await tx.omsOrder.findUniqueOrThrow({ where: { id: o.id } });
      // M1-01 (D-127): leaving the warehouse puts the OMS order on Out for delivery (was 'shipped').
      assert.equal(fixed.status, 'out_for_delivery');
      assert.ok(fixed.clientShippingRateAppliedAt, 'the fee is fixed when the order leaves the warehouse');

      await tx.shippingFeeGroup.update({ where: { id: group.id }, data: { baseRate: new Prisma.Decimal('9') } });
      await fees.syncClientRate(tx, o.id, { lock: false });
      await fees.syncClientRate(tx, o.id, { lock: true });
      assert.equal(await fee(), '4.00', 'a rate change after that never changes the order fee');
    });
  }

  async function carrierCostIdempotent() {
    await rolledBack(async (tx) => {
      const o = await order(tx, { withShipment: true });
      const shipment = await tx.carrierShipment.findUniqueOrThrow({ where: { id: o.shipmentId! } });
      const event = (id: string, at: string, cost: number) => ({
        providerCode: shipment.providerCode,
        externalEventId: id,
        timestamp: new Date(at),
        rawPayload: { shipping_cost: cost, currency: 'USD' },
      });
      const cost = async () => (await tx.carrierShipment.findUniqueOrThrow({ where: { id: shipment.id } })).shippingCost?.toFixed(2);
      const read = () => tx.carrierShipment.findUniqueOrThrow({ where: { id: shipment.id } });

      assert.equal(await applyCarrierCostEvent(tx, await read(), event('e1', '2026-12-01T10:00:00Z', 2)), 'carrier_cost_updated');
      assert.equal(await applyCarrierCostEvent(tx, await read(), event('e1', '2026-12-01T10:00:00Z', 2)), 'skipped_duplicate');
      assert.equal(await applyCarrierCostEvent(tx, await read(), event('e0', '2026-11-30T10:00:00Z', 7)), 'skipped_stale');
      assert.equal(await cost(), '2.00', 'a repeated or older event never changes the cost');
      assert.equal(await tx.carrierCostChange.count({ where: { carrierShipmentId: shipment.id, applied: true } }), 1);

      await setManualCarrierCost(tx, await admin(), { omsOrderId: o.id, amount: 1.5, currency: 'USD', reason: 'Agreed discount' });
      await applyCarrierCostEvent(tx, await read(), event('e2', '2026-12-02T10:00:00Z', 3));
      const after = await read();
      assert.equal(after.shippingCost?.toFixed(2), '3.00', 'the carrier value is still recorded');
      assert.equal(after.costUsd?.toFixed(2), '1.50', 'a manual cost is not replaced by a later carrier value');
    });
  }

  async function missingCarrierCostFlagged() {
    await rolledBack(async (tx) => {
      await settings(tx, { base: '10', step: '5', charge: '1' });
      await damascusGroup(tx);
      const o = await order(tx, { withShipment: true });
      await tx.outboundOrder.update({ where: { id: o.outboundId }, data: { status: 'shipped', shippedAt: new Date() } });
      await outboundSync().syncFromOutbound(tx, o.outboundId);
      const m = await marker(tx, o.id, CARRIER_COST_FIELD);
      assert.ok(m, 'an order that left the warehouse without a carrier cost is listed');
      assert.equal(m.status, 'open');
      assert.equal(m.reason, 'no_cost');

      const shipment = await tx.carrierShipment.findUniqueOrThrow({ where: { id: o.shipmentId! } });
      await applyCarrierCostEvent(tx, shipment, {
        providerCode: shipment.providerCode,
        externalEventId: 'cost-1',
        timestamp: new Date(),
        rawPayload: { shipping_cost: 2, currency: 'USD' },
      });
      assert.equal((await marker(tx, o.id, CARRIER_COST_FIELD))?.status, 'resolved', 'the carrier cost closes it');
    });
  }

  async function sypCarrierCostKeepsBoth() {
    await rolledBack(async (tx) => {
      const o = await order(tx, { withShipment: true });
      const shipment = await tx.carrierShipment.findUniqueOrThrow({ where: { id: o.shipmentId! } });
      await applyCarrierCostEvent(tx, shipment, {
        providerCode: shipment.providerCode,
        externalEventId: 'syp-1',
        timestamp: new Date(),
        rawPayload: { shipping_cost: 300, currency: 'SYP' },
      });
      let row = await tx.carrierShipment.findUniqueOrThrow({ where: { id: shipment.id } });
      assert.equal(row.costUsd, null, 'no USD value until an admin enters the rate');
      assert.equal((await marker(tx, o.id, CARRIER_COST_FIELD))?.reason, 'no_rate');

      await setCarrierCostRate(tx, await admin(), {
        omsOrderId: o.id,
        fxRate: 120,
        fxRateDate: '2026-12-03',
        reason: 'Rate of the carrier invoice',
      });
      row = await tx.carrierShipment.findUniqueOrThrow({ where: { id: shipment.id } });
      assert.equal(row.shippingCost?.toFixed(2), '300.00', 'the SYP amount is never overwritten');
      assert.equal(row.currency, 'SYP_NEW', 'one code for the lira (D-183)');
      assert.equal(row.costFxRate?.toFixed(0), '120');
      assert.equal(row.costFxRateDate?.toISOString().slice(0, 10), '2026-12-03');
      assert.equal(row.costUsd?.toFixed(2), '2.50', 'the USD equivalent is stored next to it');
      assert.equal((await marker(tx, o.id, CARRIER_COST_FIELD))?.status, 'resolved');

      // D-183: nobody types a rate any more. The rate of the old cost does not count for the new one.
      await setManualCarrierCost(tx, await admin(), { omsOrderId: o.id, amount: 500, currency: 'SYP', reason: 'No rate given' });
      row = await tx.carrierShipment.findUniqueOrThrow({ where: { id: shipment.id } });
      assert.deepEqual([row.manualCostAmount?.toFixed(2), row.manualCostCurrency, row.costFxRate, row.costUsd], ['500.00', 'SYP_NEW', null, null]);
    });
  }

  async function manualEditsAudited() {
    const o = await order(prisma, { withShipment: true });
    const svc = Object.create(OmsOrdersService.prototype) as OmsOrdersService;
    Object.assign(svc, {
      prisma,
      events: new OmsOrderEventsService(prisma as never),
      realtime: { emitOmsOrderEvent: () => undefined },
      emitOms: () => undefined,
    });
    const user = await admin();
    const audits = (action: string) =>
      prisma.$queryRaw<Array<{ previous_state: unknown; new_state: unknown }>>(Prisma.sql`
        SELECT previous_state, new_state FROM audit_logs WHERE resource_id = ${o.id}::uuid AND action = ${action}`);
    const feeNow = async () =>
      (await prisma.omsOrder.findUniqueOrThrow({ where: { id: o.id } })).shippingFee?.toFixed(2) ?? null;
    try {
      const before = await feeNow();
      await assert.rejects(svc.adjustShippingFee(user, o.id, { shippingFee: 5 }), /reason/i);
      await assert.rejects(svc.adjustCarrierCost(user, o.id, { carrierCostUsd: 2 } as never), /reason/i);
      assert.equal(await feeNow(), before, 'a refused edit changes nothing');

      await svc.adjustShippingFee(user, o.id, { shippingFee: 5, reason: 'Agreed with the client' });
      await svc.adjustCarrierCost(user, o.id, { amount: 2, currency: 'USD', reason: 'Carrier invoice' } as never);
      const fee = await audits('finance.shipping_fee.adjusted');
      assert.equal(fee.length, 1, 'fee edit audited (who, when, why, before, after)');
      assert.equal((await audits('finance.carrier_cost.adjusted')).length, 1, 'carrier cost edit audited');
      const meta = JSON.stringify(fee[0]);
      assert.match(meta, /Agreed with the client/);
      assert.match(meta, /"5\.00"/);
      assert.match(meta, /"0\.00"/);
    } finally {
      await o.cleanup();
    }
  }

  return [
    {
      name: 'FIN-0024 incomplete weight settings never block: fee 0, marked "was missing" and finance staff notified',
      run: incompleteSettingsNeverBlock,
    },
    { name: 'FIN-0031 every fee skip reason is stored on the order marker', run: everySkipReasonRecorded },
    {
      name: 'FIN-0032 the fee is recalculated until the order leaves the warehouse, then fixed',
      run: feeFixedWhenLeavingWarehouse,
    },
    {
      name: 'FIN-0036 a repeated or older carrier cost event changes nothing; a manual cost is not replaced',
      run: carrierCostIdempotent,
    },
    {
      name: 'FIN-0037 an order that leaves the warehouse without a carrier cost is flagged; the cost closes it',
      run: missingCarrierCostFlagged,
    },
    {
      name: 'FIN-0213 an SYP carrier cost keeps the SYP amount, the admin rate and date, and the USD equivalent',
      run: sypCarrierCostKeepsBoth,
    },
    {
      name: 'FIN-0039 a shipping fee or carrier cost edit needs a reason and writes a finance audit row',
      run: manualEditsAudited,
    },
  ];
}

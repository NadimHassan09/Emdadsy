/**
 * M1-07 / D-131 (REMAINING-WORK-AGREED.md section 8): order editing and carrier change, the safe parts.
 *   D1 admin quantity change before picking: the reservation is released and re-made in one transaction
 *      (reserved = new quantity, available stock consistent), COD = new total, no COD record, no fee fixed.
 *   D2 stock short: 409 with the product name, and nothing changed (the old reservation stays).
 *   D3 owner 2026-12-12: staff change the COD through the product prices: a staff product change brings an
 *      old hand-typed COD back to the products total. A shipping fee typed in the edit form is kept.
 *   D4 after dispatch the edit is refused; order, reservation, COD and fees are unchanged.
 *   D5 carrier change before handover leaves exactly one active carrier shipment; after handover it is
 *      refused with the reason and still one.
 *   D6 client edit in confirmed_waiting_for_admin_approval keeps the status; stock stays consistent.
 *   D7 the migration adds cod_amount_manual with default false and is safe to run twice.
 * Every case calls the services the buttons and the client portal call. No carrier is called (the
 * carrier shipment row is the only direct write, as only a live carrier creates it). Rows are removed in
 * `finally`.
 */
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Prisma, PrismaClient, UserRole } from '@prisma/client';

import { AuditLogService } from '../../common/audit/audit-log.service';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { ClientOmsOrdersService } from '../../modules/client-portal/oms/client-oms-orders.service';
import { OmsOrderEventsService } from '../../modules/oms/oms-order-events.service';
import { OmsOrdersService } from '../../modules/oms/oms-orders.service';
import { OmsOutboundSyncService } from '../../modules/oms/oms-outbound-sync.service';
import { OrderAllocationService } from '../../modules/oms/order-allocation.service';
import { CodRecordsService } from '../../modules/cod/cod-records.service';
import { ShippingAutoReturnService } from '../../modules/shipping/shipping-auto-return.service';
import { ShippingTrackingService } from '../../modules/shipping/shipping-tracking.service';

import { FINANCE_TEST_COMPANY_ID, seedAdminId } from './finance-fixtures';

type Case = { name: string; run: () => Promise<void> };

const PICKING_MSG = 'Products and quantities can no longer be changed: picking has started.';
/** Option A (owner 2026-12-11): staff may edit a picked order, but never while the pick is running. */
const STAFF_PICKING_MSG = 'Products and quantities cannot be changed while picking is in progress.';
const LEFT_MSG =
  'Products and quantities can no longer be changed: the order left the warehouse. Use the audited COD correction.';
const CARRIER_MSG = 'The carrier already has the parcel and cannot cancel it. Use the return flow.';

export function m107Cases(prisma: PrismaClient): Case[] {
  const realtime = {
    emitOmsOrderEvent: () => undefined,
    emitAuditLogCreated: () => undefined,
    emitInventoryChanged: () => undefined,
    emitCodUpdated: () => undefined,
    emitOmsReturnEvent: () => undefined,
  } as never;
  const companyAccess = new CompanyAccessService(prisma as never);
  const audit = new AuditLogService(prisma as never, realtime);
  const autoReturn = new ShippingAutoReturnService(prisma as never, realtime, null as never, null as never, null as never, null as never);
  // No carrier is ever called: the manual shipments below take the local cancel path, and the registry is a stub.
  const tracking = new ShippingTrackingService(
    prisma as never,
    { get: () => undefined } as never,
    autoReturn,
    realtime,
    { decrypt: (s: string) => s } as never,
  );
  const events = new OmsOrderEventsService(prisma as never);
  // The reservation is switched on, as in production: this is the stock behaviour the case must prove.
  const allocation = new OrderAllocationService(
    { get: (key: string) => (key === 'ALLOCATE_ON_ORDER_CREATE' ? 'true' : undefined) } as never,
    events,
  );
  const n = null as never;
  const sync = new OmsOutboundSyncService(prisma as never, events, allocation, realtime, n);
  const cod = new CodRecordsService(prisma as never, companyAccess, realtime, {} as never, { get: () => undefined } as never);
  const orders = new OmsOrdersService(
    prisma as never,
    n, // outbound
    companyAccess,
    allocation,
    events,
    sync,
    realtime,
    cod,
    { assertLiveCarrierSelection: async () => undefined } as never, // shipping: the carrier check needs a live carrier
    tracking,
    n, // geo (no address change in these cases)
    { cancelUnconfirmedDraftReturns: async () => ({ cancelledIds: [] }) } as never,
    // The fee step is not under test: it reports "already applied", so no fee is written or fixed.
    { syncClientRate: async () => ({ applied: false, reason: 'already_applied' }) } as never,
    n, // billingAccess
    n, // omsReturns
    audit,
  );
  const clientOrders = new ClientOmsOrdersService(prisma as never, orders, { syncCompanyOrders: () => undefined } as never);

  async function staff(role: UserRole = 'super_admin') {
    return {
      id: await seedAdminId(prisma),
      role,
      companyId: null,
      tenantScope: 'all' as const,
      authorizedCompanyIds: [],
      email: 'finance-suite@emdad.example',
    } as never;
  }

  async function clientPrincipal() {
    return {
      id: await seedAdminId(prisma),
      email: null,
      fullName: 'Finance suite',
      role: 'client_admin' as const,
      companyId: FINANCE_TEST_COMPANY_ID,
      companyName: 'QA',
    };
  }

  type Fixture = {
    orderId: string;
    outboundId: string | null;
    productId: string;
    providerId: string | null;
    cleanup: () => Promise<void>;
  };

  const UNIT_PRICE = '3.50';

  /**
   * An OMS order with one line of `qty` x 3.50, paid by COD. With `outbound` it is an approved order: the
   * outbound has the same line, `onHand` units are on a shelf and `qty` of them are reserved (made by the
   * real reservation helper). `shipment` adds a created carrier shipment (provider code `manual`).
   */
  async function createOrder(opts: {
    omsStatus: string;
    outbound?: string;
    qty?: number;
    onHand?: number;
    shipment?: boolean;
    cod?: { amount: string; manual: boolean };
    shippedAt?: Date;
  }): Promise<Fixture> {
    const createdBy = await seedAdminId(prisma);
    const tag = randomUUID().slice(0, 8);
    const qty = opts.qty ?? 2;
    const total = new Prisma.Decimal(UNIT_PRICE).mul(qty);
    const product = await prisma.product.create({
      data: {
        companyId: FINANCE_TEST_COMPANY_ID,
        name: `M107 product ${tag}`,
        sku: `M107-${tag}`,
        weightKg: new Prisma.Decimal('1'),
        lengthCm: new Prisma.Decimal('10'),
        widthCm: new Prisma.Decimal('10'),
        heightCm: new Prisma.Decimal('10'),
      },
      select: { id: true },
    });
    if (opts.onHand != null) {
      const location = await prisma.location.findFirstOrThrow({ where: { status: 'active' }, select: { id: true, warehouseId: true } });
      await prisma.$executeRaw`
        INSERT INTO current_stock (id, company_id, product_id, location_id, warehouse_id, quantity_on_hand)
        VALUES (${randomUUID()}::uuid, ${FINANCE_TEST_COMPANY_ID}::uuid, ${product.id}::uuid,
                ${location.id}::uuid, ${location.warehouseId}::uuid, ${opts.onHand})
      `;
    }
    const outbound = opts.outbound
      ? await prisma.outboundOrder.create({
          data: {
            companyId: FINANCE_TEST_COMPANY_ID,
            destinationAddress: `M107 ${tag}`,
            requiredShipDate: new Date(),
            createdBy,
            status: opts.outbound,
            ...(opts.shippedAt ? { shippedAt: opts.shippedAt } : {}),
            lines: {
              create: [
                {
                  productId: product.id,
                  requestedQuantity: new Prisma.Decimal(qty),
                  lineNumber: 1,
                  unitPrice: new Prisma.Decimal(UNIT_PRICE),
                  lineTotal: total,
                },
              ],
            },
          } as never,
          select: { id: true, lines: { select: { id: true, productId: true, requestedQuantity: true, specificLotId: true } } },
        })
      : null;
    const order = await prisma.omsOrder.create({
      data: {
        companyId: FINANCE_TEST_COMPANY_ID,
        status: opts.omsStatus,
        outboundOrderId: outbound?.id ?? null,
        requiredShipDate: new Date(),
        recipientName: 'Finance Test',
        recipientPhone: '0944000000',
        paymentMethod: 'COD',
        codAmount: new Prisma.Decimal(opts.cod?.amount ?? total.toString()),
        codAmountManual: opts.cod?.manual ?? false,
        subtotal: total,
        currency: 'USD',
        clientReference: `M107-${tag}`,
        createdBy,
        lines: {
          create: [
            {
              productId: product.id,
              requestedQuantity: new Prisma.Decimal(qty),
              lineNumber: 1,
              unitPrice: new Prisma.Decimal(UNIT_PRICE),
              lineTotal: total,
            },
          ],
        },
      } as never,
      select: { id: true },
    });
    if (outbound && opts.onHand != null && ['draft', 'allocated', 'confirmed'].includes(opts.outbound!)) {
      await prisma.$transaction(async (tx) => {
        await allocation.allocateOrder(tx, {
          outboundOrderId: outbound.id,
          companyId: FINANCE_TEST_COMPANY_ID,
          actorUserId: createdBy,
          previousStatus: opts.outbound as never,
          lines: outbound.lines.map((l) => ({
            outboundOrderLineId: l.id,
            productId: l.productId,
            requestedQty: l.requestedQuantity,
            specificLotId: l.specificLotId,
          })),
        });
      });
    }
    let providerId: string | null = null;
    if (opts.shipment && outbound) {
      const provider = await prisma.shippingProvider.create({ data: { code: `M107_TEST_${tag}`, name: 'M1-07 test carrier' } });
      providerId = provider.id;
      await prisma.carrierShipment.create({
        data: {
          outboundOrderId: outbound.id,
          providerId: provider.id,
          providerCode: 'manual',
          externalAwb: `M107-${tag}`,
          trackingNumber: `M107-${tag}`,
          status: 'created',
        },
      });
    }
    return {
      orderId: order.id,
      outboundId: outbound?.id ?? null,
      productId: product.id,
      providerId,
      cleanup: async () => {
        await prisma.notification.deleteMany({ where: { referenceId: order.id } });
        await prisma.omsOrderEvent.deleteMany({ where: { OR: [{ omsOrderId: order.id }, ...(outbound ? [{ outboundOrderId: outbound.id }] : [])] } });
        await prisma.codRecord.deleteMany({ where: { omsOrderId: order.id } });
        await prisma.inboundSourceAllocation.deleteMany({ where: { omsOrderId: order.id } });
        await prisma.omsOrder.deleteMany({ where: { id: order.id } });
        if (outbound) {
          await prisma.carrierShipmentEvent.deleteMany({ where: { carrierShipmentId: { in: (await prisma.carrierShipment.findMany({ where: { outboundOrderId: outbound.id }, select: { id: true } })).map((s) => s.id) } } });
          await prisma.carrierShipment.deleteMany({ where: { outboundOrderId: outbound.id } });
          await prisma.stockReservation.deleteMany({ where: { outboundOrderId: outbound.id } });
          await prisma.outboundOrder.deleteMany({ where: { id: outbound.id } });
        }
        if (providerId) await prisma.shippingProvider.deleteMany({ where: { id: providerId } });
        await prisma.currentStock.deleteMany({ where: { productId: product.id } });
        await prisma.product.deleteMany({ where: { id: product.id } });
      },
    };
  }

  const orderRow = (f: Fixture) => prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId }, include: { lines: true } });
  const outboundRow = (f: Fixture) =>
    prisma.outboundOrder.findUniqueOrThrow({ where: { id: f.outboundId! }, include: { lines: true } });
  const activeReserved = async (f: Fixture) => {
    const agg = await prisma.stockReservation.aggregate({
      where: { outboundOrderId: f.outboundId!, status: 'active' },
      _sum: { quantity: true },
    });
    return Number(agg._sum.quantity?.toString() ?? '0');
  };
  const stock = async (f: Fixture) => {
    const agg = await prisma.currentStock.aggregate({
      where: { productId: f.productId },
      _sum: { quantityOnHand: true, quantityReserved: true, quantityAvailable: true },
    });
    return {
      onHand: Number(agg._sum.quantityOnHand?.toString() ?? '0'),
      reserved: Number(agg._sum.quantityReserved?.toString() ?? '0'),
      available: Number(agg._sum.quantityAvailable?.toString() ?? '0'),
    };
  };
  const activeShipments = (f: Fixture) =>
    prisma.carrierShipment.count({
      where: { outboundOrderId: f.outboundId!, supersededAt: null, status: { not: 'failed' } },
    });

  /** Runs the promise and asserts it fails with HTTP 409 whose message contains `text`. */
  async function expect409(run: () => Promise<unknown>, text: string) {
    let error: unknown = null;
    try {
      await run();
    } catch (e) {
      error = e;
    }
    assert.ok(error, 'the call must be refused');
    const err = error as { getStatus?: () => number; message?: string };
    assert.equal(err.getStatus?.(), 409, `expected 409, got ${err.getStatus?.()} (${err.message})`);
    assert.ok(String(err.message).includes(text), `message "${err.message}" must contain "${text}"`);
  }

  return [
    {
      name: 'M1-07 D1 admin quantity change before picking: the reservation is released and re-made in one transaction, COD follows, no COD record and no fee fixed',
      run: async () => {
        const f = await createOrder({ omsStatus: 'processing', outbound: 'allocated', qty: 2, onHand: 10 });
        try {
          const admin = await staff();
          assert.equal(await activeReserved(f), 2, 'the order starts with 2 reserved');
          assert.deepEqual(await stock(f), { onHand: 10, reserved: 2, available: 8 });

          const result = await orders.update(f.orderId, admin, { lines: [{ productId: f.productId, requestedQuantity: 5 }] });
          assert.equal((result as { codKeptManual?: boolean }).codKeptManual, undefined, 'no warning: the COD was not typed');

          assert.equal(await activeReserved(f), 5, 'reserved = the new quantity');
          assert.deepEqual(await stock(f), { onHand: 10, reserved: 5, available: 5 }, 'available stock is consistent');
          const released = await prisma.stockReservation.count({ where: { outboundOrderId: f.outboundId!, status: 'released' } });
          assert.ok(released >= 1, 'the old reservation was released, not deleted');

          const order = await orderRow(f);
          assert.equal(order.lines.length, 1);
          assert.equal(order.lines[0].requestedQuantity.toString(), '5');
          assert.equal(order.codAmount?.toString(), '17.5', 'COD = the new total (5 x 3.50)');
          assert.equal(order.codAmountManual, false);
          assert.equal(order.subtotal?.toString(), '17.5');
          const outbound = await outboundRow(f);
          assert.equal(outbound.lines.length, 1);
          assert.equal(outbound.lines[0].requestedQuantity.toString(), '5', 'the warehouse copy follows');
          assert.equal(outbound.codAmount?.toString(), '17.5');
          assert.equal(await prisma.codRecord.count({ where: { omsOrderId: f.orderId } }), 0, 'no COD record was made');
          assert.equal(order.clientShippingRateAppliedAt, null, 'no fee was fixed (D-004)');
          assert.equal(order.shippingFee, null);
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      name: 'M1-07 D2 stock short: 409 with the product name and nothing changed (the old reservation stays)',
      run: async () => {
        const f = await createOrder({ omsStatus: 'processing', outbound: 'allocated', qty: 2, onHand: 4 });
        try {
          const admin = await staff();
          const sku = (await prisma.product.findUniqueOrThrow({ where: { id: f.productId }, select: { sku: true } })).sku;
          await expect409(
            () => orders.update(f.orderId, admin, { lines: [{ productId: f.productId, requestedQuantity: 9 }] }),
            sku,
          );
          assert.equal(await activeReserved(f), 2, 'the old reservation is intact');
          assert.deepEqual(await stock(f), { onHand: 4, reserved: 2, available: 2 });
          const order = await orderRow(f);
          assert.equal(order.lines[0].requestedQuantity.toString(), '2');
          assert.equal(order.codAmount?.toString(), '7');
          assert.equal((await outboundRow(f)).lines[0].requestedQuantity.toString(), '2');
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      name: 'M1-07 D3 (owner 2026-12-12) a staff product change brings a hand-typed COD back to the products total',
      run: async () => {
        const f = await createOrder({ omsStatus: 'processing', outbound: 'allocated', qty: 2, onHand: 10 });
        try {
          const admin = await staff();
          // An older hand-typed COD (the API still accepts it) is marked as typed by hand.
          await orders.update(f.orderId, admin, { codAmount: 12 });
          const typed = await orderRow(f);
          assert.equal(typed.codAmount?.toString(), '12');
          assert.equal(typed.codAmountManual, true);

          const result = await orders.update(f.orderId, admin, { lines: [{ productId: f.productId, requestedQuantity: 4 }] });
          assert.equal((result as { codKeptManual?: boolean }).codKeptManual, undefined, 'no kept-COD warning any more');
          const after = await orderRow(f);
          assert.equal(after.codAmount?.toString(), '14', 'the COD follows the products (4 x 3.50)');
          assert.equal(after.codAmountManual, false);
          assert.equal(after.lines[0].requestedQuantity.toString(), '4');
          assert.equal(after.subtotal?.toString(), '14', 'the subtotal still follows the lines (4 x 3.50)');
          assert.equal(await activeReserved(f), 4, 'the reservation still follows the lines');
          assert.equal(await prisma.codRecord.count({ where: { omsOrderId: f.orderId } }), 0);
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      name: 'M1-07 D3b (owner 2026-12-12) a shipping fee typed in the edit form is saved and kept on the next edit',
      run: async () => {
        const f = await createOrder({ omsStatus: 'processing', outbound: 'allocated', qty: 2, onHand: 10 });
        try {
          const admin = await staff();
          // The edit form sends the whole form: the fee together with the other fields.
          await orders.update(f.orderId, admin, { shippingFee: 9.5, notes: 'fee from the edit form', paymentMethod: 'COD' });
          const saved = await orderRow(f);
          assert.equal(saved.shippingFee?.toString(), '9.5', 'the typed fee is saved');
          assert.notEqual(saved.clientShippingRateAppliedAt, null, 'the typed fee is fixed, so the fee engine keeps it');
          assert.equal((saved.clientShippingRateBreakdown as { manualOverride?: boolean }).manualOverride, true);
          const adjusted = await prisma.omsOrderEvent.count({ where: { omsOrderId: f.orderId, eventType: 'shipping_fee.adjusted' } });
          assert.equal(adjusted, 1, 'the change is on the timeline');

          // A later edit of something else (the form re-sends the same fee) keeps it.
          await orders.update(f.orderId, admin, { shippingFee: 9.5, notes: 'second edit', lines: [{ productId: f.productId, requestedQuantity: 3 }] });
          const later = await orderRow(f);
          assert.equal(later.shippingFee?.toString(), '9.5', 'still the typed fee');
          assert.equal(later.codAmount?.toString(), '10.5', 'the COD follows the products (3 x 3.50)');
          assert.equal(
            await prisma.omsOrderEvent.count({ where: { omsOrderId: f.orderId, eventType: 'shipping_fee.adjusted' } }),
            1,
            'an unchanged fee is not logged again',
          );
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      name: 'M1-07 D4 after picking started or after dispatch the edit is refused; order, reservation, COD and fees are unchanged',
      run: async () => {
        // Picking started: the reservation is active and must stay.
        const picking = await createOrder({ omsStatus: 'processing', outbound: 'allocated', qty: 2, onHand: 10 });
        // Left the warehouse: the order is out for delivery.
        const sent = await createOrder({ omsStatus: 'out_for_delivery', outbound: 'shipped', qty: 2, shippedAt: new Date() });
        try {
          const admin = await staff();
          await prisma.outboundOrder.update({ where: { id: picking.outboundId! }, data: { status: 'picking', pickingStartedAt: new Date() } });
          const snapshot = async (f: Fixture) => {
            const o = await orderRow(f);
            return {
              status: o.status,
              lines: o.lines.map((l) => `${l.productId}:${l.requestedQuantity}`),
              cod: o.codAmount?.toString(),
              manual: o.codAmountManual,
              fee: o.shippingFee?.toString() ?? null,
              feeFixedAt: o.clientShippingRateAppliedAt?.toISOString() ?? null,
              reserved: await activeReserved(f),
            };
          };

          const beforePicking = await snapshot(picking);
          await expect409(
            () => orders.update(picking.orderId, admin, { lines: [{ productId: picking.productId, requestedQuantity: 5 }] }),
            STAFF_PICKING_MSG,
          );
          assert.deepEqual(await snapshot(picking), beforePicking, 'nothing changed after picking started');
          assert.equal(await activeReserved(picking), 2);

          const beforeSent = await snapshot(sent);
          await expect409(
            () => orders.update(sent.orderId, admin, { lines: [{ productId: sent.productId, requestedQuantity: 5 }] }),
            LEFT_MSG,
          );
          // Address, recipient and notes are refused too once the order left the warehouse.
          await expect409(() => orders.update(sent.orderId, admin, { notes: 'late note' }), 'left the warehouse');
          assert.deepEqual(await snapshot(sent), beforeSent, 'nothing changed after dispatch');
          assert.equal(await prisma.codRecord.count({ where: { omsOrderId: sent.orderId } }), 0);
        } finally {
          await picking.cleanup();
          await sent.cleanup();
        }
      },
    },
    {
      name: 'M1-07 D5 carrier change before handover leaves exactly one active carrier shipment; after handover it is refused with the reason, still one',
      run: async () => {
        const f = await createOrder({ omsStatus: 'ready_to_ship', outbound: 'ready_to_ship', qty: 2, shipment: true });
        try {
          const admin = await staff();
          assert.equal(await activeShipments(f), 1, 'one active shipment to start with');

          // Before handover: the shipment is cancelled and unlinked (M6), the new carrier is set.
          await orders.changeCarrier(f.orderId, admin, { shippingProviderCode: 'FATIH_CARGO' });
          assert.equal(await activeShipments(f), 0, 'the old shipment is no longer active');
          const afterChange = await orderRow(f);
          assert.equal(afterChange.shippingProviderCode, 'FATIH_CARGO');
          assert.equal(afterChange.trackingNumber, null, 'the old tracking number is unlinked');
          const old = await prisma.carrierShipment.findMany({ where: { outboundOrderId: f.outboundId! } });
          assert.equal(old.length, 1);
          assert.ok(old[0].supersededAt, 'the old shipment is superseded, not deleted');

          // The next send creates the new shipment (the one direct write: only a live carrier creates it).
          const provider = f.providerId!;
          await prisma.carrierShipment.create({
            data: {
              outboundOrderId: f.outboundId!,
              providerId: provider,
              providerCode: 'FATIH_CARGO',
              externalAwb: `M107-NEW-${randomUUID().slice(0, 8)}`,
              status: 'created',
            },
          });
          assert.equal(await activeShipments(f), 1, 'exactly one active shipment after the change');

          // After handover: refused with the reason; still exactly one.
          await prisma.omsOrder.update({ where: { id: f.orderId }, data: { status: 'out_for_delivery' } });
          await prisma.outboundOrder.update({ where: { id: f.outboundId! }, data: { status: 'shipped', shippedAt: new Date() } });
          await expect409(() => orders.changeCarrier(f.orderId, admin, { shippingProviderCode: 'BABEL_EXPRESS' }), CARRIER_MSG);
          assert.equal(await activeShipments(f), 1, 'still exactly one active shipment');
          assert.equal((await orderRow(f)).shippingProviderCode, 'FATIH_CARGO', 'the carrier did not change');
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      name: 'M1-07 D6 client edit in confirmed_waiting_for_admin_approval keeps the status, logs the field names, and leaves stock consistent',
      run: async () => {
        const f = await createOrder({ omsStatus: 'confirmed_waiting_for_admin_approval', qty: 2, onHand: 10 });
        try {
          const client = await clientPrincipal();
          const before = await stock(f);
          const note = `private-note-${randomUUID().slice(0, 6)}`;
          await clientOrders.updateEditable(client as never, f.orderId, {
            notes: note,
            lines: [{ productId: f.productId, requestedQuantity: 4 }],
          } as never);

          const order = await orderRow(f);
          assert.equal(order.status, 'confirmed_waiting_for_admin_approval', 'the status is kept');
          assert.equal(order.lines[0].requestedQuantity.toString(), '4');
          assert.equal(order.codAmount?.toString(), '14', 'COD follows the lines (a client never types it)');
          assert.deepEqual(await stock(f), before, 'nothing is reserved yet, so stock is unchanged');

          const logged = await prisma.omsOrderEvent.findMany({ where: { omsOrderId: f.orderId, eventType: 'order.client_edited' } });
          assert.equal(logged.length, 1, 'one client_edited event');
          const fields = (logged[0].payload as { fields?: string[] }).fields ?? [];
          assert.ok(fields.includes('notes') && fields.includes('lines'), `field names logged: ${fields.join(',')}`);
          assert.ok(!JSON.stringify(logged[0].payload).includes(note), 'no personal value in the log');

          const admin = await staff();
          const detail = (await orders.findById(f.orderId, admin)) as { editedByClient?: boolean };
          assert.equal(detail.editedByClient, true, 'the admin sees the "Edited by client" mark');

          // Once approved the client may not edit any more.
          await prisma.omsOrder.update({ where: { id: f.orderId }, data: { status: 'processing' } });
          let refused = false;
          try {
            await clientOrders.updateEditable(client as never, f.orderId, { notes: 'again' } as never);
          } catch {
            refused = true;
          }
          assert.ok(refused, 'an approved order is refused');
        } finally {
          await f.cleanup();
        }
      },
    },
    {
      name: 'M1-07 D7 the migration adds cod_amount_manual with default false; existing orders stay false; running it twice is safe',
      run: async () => {
        const sql = readFileSync(
          join(__dirname, '../../../prisma/migrations/20270204120000_m1_07_cod_amount_manual/migration.sql'),
          'utf8',
        );
        const statements = sql
          .split(/;\s*\n/)
          .map((st) => st.replace(/^\s*--.*$/gm, '').trim())
          .filter(Boolean);
        for (let run = 0; run < 2; run++) for (const st of statements) await prisma.$executeRawUnsafe(st);
        const col = await prisma.$queryRaw<{ column_default: string | null; is_nullable: string; data_type: string }[]>`
          SELECT column_default, is_nullable, data_type FROM information_schema.columns
           WHERE table_name = 'oms_orders' AND column_name = 'cod_amount_manual'`;
        assert.equal(col.length, 1, 'the column exists once');
        assert.equal(col[0].column_default, 'false');
        assert.equal(col[0].is_nullable, 'NO');
        assert.equal(col[0].data_type, 'boolean');
        assert.equal(await prisma.omsOrder.count({ where: { codAmountManual: true } }), 0, 'no existing order is marked manual');
      },
    },
  ];
}

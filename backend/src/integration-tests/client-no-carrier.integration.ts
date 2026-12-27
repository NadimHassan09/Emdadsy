/**
 * Owner rule (critical): for a client, EMDAD is the carrier. No client response, export, live message or API
 * document may name an outside carrier, or give its codes, its numbers or its courier's words.
 *
 * One order is planted with a full carrier trail (shipment, tracking number, carrier return, carrier change,
 * COD). Every client surface is then read with the real queries and scanned. All leaks are reported together.
 * A new internal column that reaches a client fails here even if nobody thought of it.
 *
 * Run: npm run test:integration:client-no-carrier
 */
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { NestFactory } from '@nestjs/core';
import { ApiCredentialScope, PrismaClient, UserRole, UserStatus } from '@prisma/client';
import ExcelJS from 'exceljs';

process.env.BACKUP_ENABLED = 'false';
process.env.ALLOCATE_ON_ORDER_CREATE = 'true';

import { AppModule } from '../app.module';
import { ClientPrincipal } from '../common/auth/client-principal.types';
import { AuthPrincipal } from '../common/auth/current-user.types';
import { canonicalApiDocs } from '../modules/client-portal/external-api/canonical-api-docs';
import { ExternalOmsService } from '../modules/client-portal/external-api/external-oms.service';
import { ExternalOutboundService } from '../modules/client-portal/external-api/external-outbound.service';
import { ClientOmsOrdersService } from '../modules/client-portal/oms/client-oms-orders.service';
import { ClientOmsReturnsService } from '../modules/client-portal/oms-returns/client-oms-returns.service';
import { ClientOmsExportService } from '../modules/client-portal/order-export/client-oms-export.service';
import {
  CLIENT_OMS_EXPORT_COLUMNS,
  CLIENT_OUTBOUND_EXPORT_COLUMNS,
} from '../modules/client-portal/order-export/client-order-export.columns';
import { ClientOutboundExportService } from '../modules/client-portal/order-export/client-outbound-export.service';
import { ClientOutboundOrdersService } from '../modules/client-portal/outbound/client-outbound-orders.service';
import { ClientReturnsService } from '../modules/client-portal/returns/client-returns.service';
import { ClientFinancialController } from '../modules/financial/client-financial.controller';
import { OmsOrdersService } from '../modules/oms/oms-orders.service';
import { OmsReturnsService } from '../modules/oms-returns/oms-returns.service';
import { ShippingAutoReturnService } from '../modules/shipping/shipping-auto-return.service';

const prisma = new PrismaClient();
const TAG = `nocar-${randomUUID().slice(0, 8)}`;
const AWB = `77${Date.now()}`;
const COURIER_WORDS = 'اتصلت بالزبون وسكر الخط بوجهي';
const CARRIER_NAMES = /babel|\bsila\b|fatih|\bjoud\b|\bsena\b|olivery|بابل|الفاتح|سينا/i;
const CARRIER_TEXT = /\bcarrier\b|\bAWB\b|الناقل|شركة الشحن/i;
/** A field that exists only because a carrier does. Null is allowed: old integrations still read the key. */
const CARRIER_FIELD = /carrier|awb|babel|provider|^tracking_?number$|^shipping(ServiceId|HubId|Method)$/i;
/** Neutral-on-screen tags that name no carrier; they are part of the response shape (D-127.5, D-154). */
const isShapeTag = (key: string, v: string) => (key === 'source' && v === 'carrier') || (key === 'eventType' && v.startsWith('carrier.'));

const leaks: string[] = [];

function scan(surface: string, value: unknown, path = '', key = ''): void {
  if (value === null || value === undefined) return;
  if (Array.isArray(value)) return value.forEach((v, i) => scan(surface, v, `${path}[${i}]`, key));
  if (typeof value === 'object' && !(value instanceof Date)) {
    if (typeof (value as { toFixed?: unknown }).toFixed === 'function') return; // Prisma.Decimal
    for (const [k, v] of Object.entries(value)) {
      if (CARRIER_FIELD.test(k) && v !== null && v !== undefined) leaks.push(`${surface}: field ${path}.${k}`);
      scan(surface, v, `${path}.${k}`, k);
    }
    return;
  }
  const text = String(value);
  if (isShapeTag(key, text)) return;
  if (text.includes(AWB) || text.includes(COURIER_WORDS) || CARRIER_NAMES.test(text) || CARRIER_TEXT.test(text)) {
    leaks.push(`${surface}: text ${path} = ${text.slice(0, 120)}`);
  }
}

async function cellsOf(buffer: unknown): Promise<string[]> {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(buffer as never);
  const cells: string[] = [];
  book.eachSheet((sheet) => sheet.eachRow((row) => row.eachCell((cell) => cells.push(cell.text))));
  return cells;
}

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  const get = <T>(type: new (...args: never[]) => T) => app.get(type as never, { strict: false }) as T;
  const staffOrders = get(OmsOrdersService);
  const staffReturns = get(OmsReturnsService);

  const adminRow = await prisma.user.findFirstOrThrow({
    where: { role: UserRole.super_admin, status: UserStatus.active },
    select: { id: true, email: true },
  });
  const admin: AuthPrincipal = {
    id: adminRow.id, email: adminRow.email, role: UserRole.super_admin, companyId: null, tenantScope: 'all', authorizedCompanyIds: [],
  };
  const company = await prisma.company.create({
    data: { name: `Client ${TAG}`, contactEmail: `${TAG}@test.local`, status: 'active' },
    select: { id: true, name: true },
  });
  const clientUser = await prisma.user.create({
    data: {
      email: `user-${TAG}@test.local`, passwordHash: 'not-a-login', fullName: 'Client User',
      role: UserRole.client_admin, status: UserStatus.active, companyId: company.id,
    },
    select: { id: true, email: true, fullName: true },
  });
  const client: ClientPrincipal = { ...clientUser, role: 'client_admin', companyId: company.id, companyName: company.name };
  await prisma.billingPlan.create({ data: { companyId: company.id, active: true, cycleLengthDays: 30 } });
  const warehouse = await prisma.warehouse.create({
    data: { name: TAG, code: `W-${TAG.slice(-6).toUpperCase()}`, status: 'active' },
    select: { id: true },
  });
  const bin = await prisma.location.create({
    data: { warehouseId: warehouse.id, name: 'A', fullPath: `${TAG}/A`, barcode: `${TAG}-A`, type: 'internal', status: 'active' },
    select: { id: true },
  });
  const sku = TAG.toUpperCase();
  const product = await prisma.product.create({
    data: { companyId: company.id, sku, name: sku, uom: 'piece', trackingType: 'none', status: 'active', weightKg: 1, lengthCm: 10, widthCm: 10, heightCm: 10 },
    select: { id: true },
  });
  await prisma.$executeRaw`INSERT INTO current_stock (company_id, product_id, location_id, warehouse_id, quantity_on_hand, status)
    VALUES (${company.id}::uuid, ${product.id}::uuid, ${bin.id}::uuid, ${warehouse.id}::uuid, 50, 'available')`;

  const makeOrder = async (ref: string) => {
    const o = (await staffOrders.create(admin, {
      companyId: company.id,
      requiredShipDate: new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10),
      recipientName: 'Test Recipient', recipientPhone: '+963991234567',
      city: 'دمشق', district: 'دمشق', addressLine1: 'أبو رمانة', destinationAddress: 'دمشق، أبو رمانة',
      paymentMethod: 'COD', currency: 'USD', externalReference: ref, clientReference: ref,
      lines: [{ productId: product.id, requestedQuantity: 2, unitPrice: 10 }],
    } as never)) as unknown as { id: string };
    return o.id;
  };

  console.log('plant: an order shipped with an outside carrier, that comes back');
  const orderId = await makeOrder(`${TAG}-1`);
  await staffOrders.confirm(orderId, admin);
  await staffOrders.approve(orderId, admin, { shippingFee: 4 });
  const { outboundOrderId } = await prisma.omsOrder.findUniqueOrThrow({ where: { id: orderId }, select: { outboundOrderId: true } });
  assert.ok(outboundOrderId, 'approval made the warehouse order');
  const provider = await prisma.shippingProvider.upsert({
    where: { code: 'BABEL_EXPRESS' }, update: {}, create: { code: 'BABEL_EXPRESS', name: 'Babel Express' },
  });
  const carrierFields = {
    carrier: 'Babel Express', trackingNumber: AWB, shippingMethod: 'carrier' as const, shippingProviderCode: 'BABEL_EXPRESS',
    shippingServiceId: 'SILA_SY:77', shippingHubId: 'HUB-9', babelNeighbourhoodId: 4411,
  };
  await prisma.outboundOrder.update({
    where: { id: outboundOrderId! },
    data: { ...carrierFields, status: 'shipped', shippedAt: new Date(), externalReference: `${TAG}-OUT`, clientReference: `${TAG}-OUT` },
  });
  await prisma.omsOrder.update({ where: { id: orderId }, data: { ...carrierFields, status: 'out_for_delivery', outForDeliveryAt: new Date() } });
  await prisma.carrierShipment.create({
    data: {
      outboundOrderId: outboundOrderId!, providerId: provider.id, providerCode: provider.code, externalAwb: AWB, trackingNumber: AWB,
      status: 'created', shippingCost: 3, currency: 'USD', lastTrackingStatus: 'returning_to_sender', originalCarrierStatus: COURIER_WORDS,
    },
  });
  await prisma.omsOrderEvent.create({
    data: {
      omsOrderId: orderId, companyId: company.id, eventType: 'order.carrier_changed', createdBy: admin.id,
      payload: { fromProvider: 'SILA_SY', toProvider: 'BABEL_EXPRESS', cancelledShipment: true },
    },
  });
  const auto = await get(ShippingAutoReturnService).processCarrierReturnEvent({
    omsOrderId: orderId, awb: AWB, stage: 'returning_to_sender', reason: COURIER_WORDS, originalStatus: 'Babel: مرتجع', principal: admin,
  });
  assert.ok(auto.returnId, 'the carrier event opened a return');
  // What approving that return does: the warehouse return copies the reason.
  const warehouseReturn = await prisma.returnOrder.create({
    data: {
      companyId: company.id, warehouseId: warehouse.id, originalOutboundOrderId: outboundOrderId, status: 'draft', createdBy: admin.id, notes: COURIER_WORDS,
      lines: { create: [{ productId: product.id, expectedQuantity: 2, lineNumber: 1 }] },
    },
    select: { id: true },
  });
  await prisma.omsReturn.update({ where: { id: auto.returnId! }, data: { warehouseReturnId: warehouseReturn.id } });
  await prisma.codRecord.create({
    data: {
      companyId: company.id, omsOrderId: orderId, originalAmount: 20, currency: 'USD', status: 'pending', createdBy: admin.id,
      carrierCollectedAt: new Date(), carrierRemittedAt: new Date(), remittanceReference: `BABEL-${AWB}`,
    },
  });

  console.log('plant: an order cancelled at the carrier, and the client\'s own return');
  const cancelledId = await makeOrder(`${TAG}-2`);
  await prisma.omsOrder.update({
    where: { id: cancelledId },
    data: {
      status: 'cancelled', cancelledAt: new Date(),
      cancellationReason: `Customer changed their mind (carrier Babel Express said: ${COURIER_WORDS})`,
    },
  });
  await prisma.omsOrderEvent.create({
    data: {
      omsOrderId: cancelledId, companyId: company.id, eventType: 'oms.cancelled', createdBy: admin.id,
      payload: { reason: `Cancelled locally in EMDAD by admin (carrier Babel Express said: ${COURIER_WORDS})`, via: 'admin' },
    },
  });
  const ownReturn = await prisma.omsReturn.create({
    data: {
      companyId: company.id, omsOrderId: cancelledId, status: 'requested', createdBy: clientUser.id,
      reason: 'The size is wrong', notes: 'The size is wrong',
      lines: { create: [{ productId: product.id, quantity: 1, lineNumber: 1 }] },
    },
    select: { id: true },
  });

  console.log('read every client surface');
  const oms = get(ClientOmsOrdersService);
  const outbound = get(ClientOutboundOrdersService);
  const returns = get(ClientOmsReturnsService);
  const page = { limit: 50, offset: 0 } as never;

  const list = (await oms.list(client, page)) as unknown as { items: Array<Record<string, any>> };
  assert.equal(list.items.length, 2, 'the client sees both orders');
  scan('orders list', list);
  const detail = (await oms.findOne(client, orderId)) as Record<string, any>;
  scan('order detail', detail);
  scan('cancelled order detail', await oms.findOne(client, cancelledId));
  scan('order timeline', await oms.timeline(client, orderId));
  scan('order timeline (cancelled)', await oms.timeline(client, cancelledId));
  scan('shipment movement', await oms.getShippingMovement(client, orderId, { savedOnly: true }));
  scan('orders export rows', await oms.listForExport(client, {} as never, { maxRows: 50 }));
  scan('orders export rows (ticked)', await oms.listForExport(client, {} as never, { maxRows: 50, ids: [orderId] }));

  scan('outbound list', await outbound.list(client, page));
  scan('outbound detail', await outbound.findOne(client, outboundOrderId!));
  scan('outbound export rows', await outbound.listForExport(client, {}, { maxRows: 50 }));
  scan('outbound export rows (ticked)', await outbound.listForExport(client, {}, { maxRows: 50, ids: [outboundOrderId!] }));

  const returnsPage = (await returns.list(client, page)) as unknown as { items: Array<Record<string, any>> };
  assert.equal(returnsPage.items.length, 2, 'the client sees both returns');
  scan('returns list', returnsPage);
  scan('return detail', await returns.findOne(client, auto.returnId!));
  const warehouseReturns = await get(ClientReturnsService).list(client, page);
  assert.equal(warehouseReturns.items.length, 1, 'the client sees the warehouse return');
  scan('warehouse returns list', warehouseReturns);
  scan('warehouse return detail', await get(ClientReturnsService).findOne(client, warehouseReturn.id));
  scan('COD page', await get(ClientFinancialController).listCod(client, {} as never));

  const publicOms = get(ExternalOmsService);
  const publicOutbound = get(ExternalOutboundService);
  const apiOrder = (await publicOms.findOne(client, orderId)) as Record<string, unknown>;
  const apiOutbound = (await publicOutbound.findOne(client, outboundOrderId!)) as Record<string, unknown>;
  scan('API order list', await publicOms.list(client, page));
  scan('API order', apiOrder);
  scan('API outbound list', await publicOutbound.list(client, page));
  scan('API outbound order', apiOutbound);

  console.log('export files, with a saved choice of columns that still has the removed ones');
  const oldChoice = (columns: Array<{ id: string }>) => [...columns.map((c) => c.id), 'tracking_number', 'carrier'];
  const omsExport = get(ClientOmsExportService);
  const outboundExport = get(ClientOutboundExportService);
  const omsDto = { columnIds: oldChoice(CLIENT_OMS_EXPORT_COLUMNS) } as never;
  const outDto = { columnIds: oldChoice(CLIENT_OUTBOUND_EXPORT_COLUMNS) } as never;
  const omsCsv = await omsExport.exportCsv(client, omsDto);
  assert.equal(omsCsv.rowCount, 2);
  const files: Array<[string, string[]]> = [
    ['orders CSV', omsCsv.body.split('\n')],
    ['orders CSV (ticked)', (await omsExport.exportCsv(client, { ...(omsDto as object), ids: [orderId] } as never)).body.split('\n')],
    ['orders Excel', await cellsOf((await omsExport.exportXlsx(client, omsDto)).buffer)],
    ['outbound CSV', (await outboundExport.exportCsv(client, outDto)).body.split('\n')],
    ['outbound Excel', await cellsOf((await outboundExport.exportXlsx(client, outDto)).buffer)],
    ['returns CSV', (await returns.exportCsv(client, page)).body.split('\n')],
    ['returns Excel', await cellsOf((await returns.exportXlsx(client, page)).buffer)],
  ];
  for (const [name, cells] of files) {
    assert.ok(cells.length > 1, `${name} has rows`);
    scan(name, cells);
    if (cells.some((c) => /tracking number|رقم التتبع/i.test(c))) leaks.push(`${name}: a tracking number column`);
  }

  console.log('API documents');
  for (const scope of Object.values(ApiCredentialScope)) {
    const docs = canonicalApiDocs(scope);
    scan(`API docs ${scope}`, docs);
  }
  const template = readFileSync(join(__dirname, '../pdf/templates/api-docs.html'), 'utf8');
  template.split('\n').forEach((line, i) => scan(`API docs template line ${i + 1}`, line));

  console.log('a client cannot find out the carrier by searching for it');
  for (const query of [{ orderSearch: 'Babel' }, { orderSearch: AWB }, { orderId: AWB }]) {
    const found = await oms.list(client, { ...(page as object), ...query } as never);
    if (found.total !== 0) leaks.push(`orders search ${JSON.stringify(query)} finds ${found.total}`);
  }
  const byCarrier = await oms.list(client, { ...(page as object), carrier: 'SILA_SY' } as never);
  if (byCarrier.total !== 2) leaks.push(`orders filter by carrier still filters (${byCarrier.total} of 2)`);
  const codFound = await get(ClientFinancialController).listCod(client, { search: AWB } as never);
  if (codFound.total !== 0) leaks.push(`COD search by tracking number finds ${codFound.total}`);

  assert.deepEqual([...new Set(leaks)], [], `a client can see the carrier in ${new Set(leaks).size} places`);

  console.log('what a client must still get');
  assert.equal(detail.orderNumber, list.items.find((o) => o.id === orderId)!.orderNumber);
  assert.equal(detail.status, 'return_pending_receipt');
  assert.equal(detail.activeReturn.id, auto.returnId);
  assert.ok(detail.activeReturn.returnNumber);
  assert.equal(Number(detail.shippingFee), 4, "EMDAD's own fee stays");
  const own = returnsPage.items.find((r) => r.id === ownReturn.id)!;
  assert.deepEqual([own.reason, own.notes], ['The size is wrong', 'The size is wrong'], "the client's own words stay");
  assert.ok('trackingNumber' in apiOrder && 'carrier' in apiOrder, 'integrations still find the keys');
  assert.ok('trackingNumber' in apiOutbound && 'carrier' in apiOutbound);
  const cancelled = list.items.find((o) => o.id === cancelledId)!;
  assert.equal(cancelled.cancellationReason, 'Customer changed their mind');

  console.log('what staff see does not change');
  const staffDetail = (await staffOrders.findById(orderId, admin)) as Record<string, any>;
  assert.equal(staffDetail.trackingNumber, AWB);
  assert.equal(staffDetail.linkedOutboundOrder.shippingProviderCode, 'BABEL_EXPRESS');
  assert.equal(staffDetail.activeReturn.carrierAwb, AWB);
  const staffReturn = (await staffReturns.findById(auto.returnId!, admin)) as Record<string, any>;
  assert.equal(staffReturn.reason, COURIER_WORDS);
  assert.match(staffReturn.notes, new RegExp(AWB));
  assert.match((await staffReturns.exportCsv(admin, { companyId: company.id } as never)).body, new RegExp(AWB));
  assert.equal((await staffOrders.list(admin, { limit: 5, offset: 0, companyId: company.id, orderSearch: AWB } as never)).total, 1);

  await app.close();
  console.log('client-no-carrier: all checks passed');
}

main()
  .then(() => prisma.$disconnect())
  .then(() => process.exit(0))
  .catch(async (err) => {
    console.error(err);
    await prisma.$disconnect();
    process.exit(1);
  });

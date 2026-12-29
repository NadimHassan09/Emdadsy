/** One running app and one shop for the lira cases that go through the real services. */
import 'reflect-metadata';
import { randomBytes, randomUUID } from 'node:crypto';

import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { UserRole, UserStatus, type PrismaClient } from '@prisma/client';

process.env.BACKUP_ENABLED = 'false';
// Only encrypts the made-up carrier logins of these cases.
process.env.CREDENTIALS_ENCRYPTION_KEY ??= randomBytes(32).toString('base64');
process.env.ALLOCATE_ON_ORDER_CREATE = 'true';
process.env.FINANCE_SETTLEMENTS_ENABLED = 'true';

import { AppModule } from '../../app.module';
import type { AuthPrincipal } from '../../common/auth/current-user.types';
import { ClientOmsOrdersService } from '../../modules/client-portal/oms/client-oms-orders.service';
import { locationKey } from '../../modules/shipping/shipping-fee.locations';
import { OmsOrdersService } from '../../modules/oms/oms-orders.service';

export const DAMASCUS = { city: 'دمشق', district: 'دمشق', addressLine1: 'أبو رمانة' };
export const HOMS = { city: 'حمص', district: 'مدينة حمص', addressLine1: 'الوعر' };

export type LiraWorld = Awaited<ReturnType<typeof build>>;
let world: Promise<LiraWorld> | null = null;

/** The same app and shop for every case; closed by `closeLiraApp`. */
export function liraWorld(prisma: PrismaClient): Promise<LiraWorld> {
  return (world ??= build(prisma));
}

export async function closeLiraApp(): Promise<void> {
  if (world) await (await world).app.close();
}

async function build(prisma: PrismaClient) {
  const app: INestApplicationContext = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  const tag = `lira-${randomUUID().slice(0, 8)}`;
  const row = await prisma.user.findFirstOrThrow({ where: { role: UserRole.super_admin, status: UserStatus.active } });
  const staff = (role: UserRole) =>
    ({ id: row.id, email: row.email, role, companyId: null, tenantScope: 'all', authorizedCompanyIds: [] }) as unknown as AuthPrincipal;
  const company = await prisma.company.create({ data: { name: tag, contactEmail: `${tag}@test.local`, status: 'active' } });
  await prisma.billingPlan.create({ data: { companyId: company.id, active: true, cycleLengthDays: 30 } });
  const clientUser = await prisma.user.create({
    data: { email: `${tag}@client.test`, passwordHash: 'x', fullName: 'Shop', role: UserRole.client_admin, companyId: company.id },
  });
  const warehouse = await prisma.warehouse.create({ data: { name: tag, code: `W-${tag.slice(-6).toUpperCase()}`, status: 'active' } });
  const bin = await prisma.location.create({
    data: { warehouseId: warehouse.id, name: 'A', fullPath: `${tag}/A`, barcode: `${tag}-A`, type: 'internal', status: 'active' },
  });
  const sku = tag.toUpperCase();
  const product = await prisma.product.create({
    data: { companyId: company.id, sku, name: sku, uom: 'piece', trackingType: 'none', status: 'active', weightKg: 1, lengthCm: 10, widthCm: 10, heightCm: 10 },
  });
  await prisma.$executeRaw`INSERT INTO current_stock (company_id, product_id, location_id, warehouse_id, quantity_on_hand, status)
    VALUES (${company.id}::uuid, ${product.id}::uuid, ${bin.id}::uuid, ${warehouse.id}::uuid, 100000, 'available')`;
  // This shop's own price list, in dollars: Damascus 2.50, Homs 4.00.
  for (const [governorate, baseRate] of [[DAMASCUS.city, 2.5], [HOMS.city, 4]] as const) {
    await prisma.shippingFeeGroup.create({
      data: {
        companyId: company.id, nameAr: `${tag} ${governorate}`, baseRate, baseWeightKg: 100, incrementKg: 1, incrementCharge: 1,
        locations: { create: { companyId: company.id, level: 'governorate', governorate, locationKey: locationKey({ level: 'governorate', governorate }) } },
      },
    });
  }

  const client = {
    id: clientUser.id, email: clientUser.email, fullName: 'Shop', role: 'client_admin' as const, companyId: company.id, companyName: company.name,
  };
  const form = (over: object = {}) => ({
    companyId: company.id,
    requiredShipDate: new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10),
    recipientName: 'Test Recipient',
    recipientPhone: '+963991234567',
    ...DAMASCUS,
    paymentMethod: 'COD',
    lines: [{ productId: product.id, requestedQuantity: 2, unitPrice: 1500 }],
    ...over,
  });
  const orders = app.get(OmsOrdersService);
  const shop = app.get(ClientOmsOrdersService);
  return {
    prisma, app, tag, company, client, product, warehouse, bin, sku, orders, shop, form,
    admin: staff(UserRole.super_admin),
    manager: staff(UserRole.wh_manager),
    create: (over: object = {}, who: 'admin' | 'shop' = 'admin') =>
      (who === 'admin' ? orders.create(staff(UserRole.super_admin), form(over) as never) : shop.create(client, form(over) as never)) as unknown as Promise<{ id: string }>,
    read: (id: string) =>
      prisma.omsOrder.findUniqueOrThrow({ where: { id }, include: { lines: true, codRecord: true, outboundOrder: { include: { lines: true } } } }),
    approve: async (id: string) => {
      await orders.confirm(id, staff(UserRole.super_admin));
      await orders.approve(id, staff(UserRole.super_admin), {} as never);
    },
    countOrders: () => prisma.omsOrder.count({ where: { companyId: company.id } }),
  };
}

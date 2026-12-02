/**
 * Test data for the finance database suite (FIN-0007). Rows are written straight with Prisma so a
 * case controls exactly the state it starts from; every helper returns a cleanup that removes
 * what it created.
 */
import { randomUUID } from 'node:crypto';

import { Prisma, PrismaClient } from '@prisma/client';

/** Seeded QA company (same default as the other database suites). */
export const FINANCE_TEST_COMPANY_ID =
  process.env.QA_COMPANY_ID ?? '00000000-0000-4000-8000-000000000001';

const SEED_ADMIN_EMAIL = 'superadmin@emdad.example';

export type FinanceRowCounts = { products: number; omsOrders: number; codRecords: number };

/** Rows of the test company in the tables the finance fixtures write. */
export async function countFinanceRows(prisma: PrismaClient): Promise<FinanceRowCounts> {
  const where = { companyId: FINANCE_TEST_COMPANY_ID };
  const [products, omsOrders, codRecords] = await Promise.all([
    prisma.product.count({ where }),
    prisma.omsOrder.count({ where }),
    prisma.codRecord.count({ where }),
  ]);
  return { products, omsOrders, codRecords };
}

export async function seedAdminId(prisma: PrismaClient): Promise<string> {
  const user = await prisma.user.findFirst({ where: { email: SEED_ADMIN_EMAIL }, select: { id: true } });
  if (!user) throw new Error(`Seed user ${SEED_ADMIN_EMAIL} not found.`);
  return user.id;
}

export type DeliveredCodOrder = {
  orderId: string;
  codRecordId: string;
  productId: string;
  cleanup: () => Promise<void>;
};

/**
 * A delivered OMS order paid by COD, with one line and a pending COD record of the same amount
 * (the state `generateForDeliveredOrder` produces).
 */
export async function createDeliveredCodOrder(
  prisma: PrismaClient,
  opts: { codAmount?: string; weightKg?: string; status?: 'delivered' | 'out_for_delivery' } = {},
): Promise<DeliveredCodOrder> {
  const status = opts.status ?? 'delivered';
  const createdBy = await seedAdminId(prisma);
  const amount = new Prisma.Decimal(opts.codAmount ?? '10.00');
  const tag = randomUUID().slice(0, 8);

  const product = await prisma.product.create({
    data: {
      companyId: FINANCE_TEST_COMPANY_ID,
      name: `Finance test product ${tag}`,
      sku: `FIN-TEST-${tag}`,
      weightKg: new Prisma.Decimal(opts.weightKg ?? '1'),
    },
    select: { id: true },
  });

  const order = await prisma.omsOrder.create({
    data: {
      companyId: FINANCE_TEST_COMPANY_ID,
      status,
      requiredShipDate: new Date(),
      deliveredAt: status === 'delivered' ? new Date() : null,
      paymentMethod: 'COD',
      codAmount: amount,
      currency: 'USD',
      codStatus: 'pending',
      codGenerationStatus: 'ok',
      clientReference: `FIN-TEST-${tag}`,
      createdBy,
      lines: {
        create: [{ productId: product.id, requestedQuantity: new Prisma.Decimal(1), lineNumber: 1, unitPrice: amount, lineTotal: amount }],
      },
    },
    select: { id: true },
  });

  // Only a delivered order has a COD record (R-010); an undelivered one gets none.
  const cod = status !== 'delivered' ? null : await prisma.codRecord.create({
    data: {
      companyId: FINANCE_TEST_COMPANY_ID,
      omsOrderId: order.id,
      originalAmount: amount,
      currency: 'USD',
      status: 'pending',
      accountAmount: amount,
      createdBy,
    },
    select: { id: true },
  });

  return {
    orderId: order.id,
    codRecordId: cod?.id ?? '',
    productId: product.id,
    cleanup: async () => {
      // The order cascades to its lines, events, COD record and COD adjustments.
      await prisma.omsOrder.deleteMany({ where: { id: order.id } });
      await prisma.product.deleteMany({ where: { id: product.id } });
    },
  };
}

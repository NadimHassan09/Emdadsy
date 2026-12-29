/**
 * D-171: practice orders in lira and dollars, for the demo and the lira test suite. Never for a real server.
 *
 *   docker compose -p emdad-demo exec -T backend node dist/src/scripts/lira-demo.js example
 *   docker compose -p emdad-demo exec -T backend node dist/src/scripts/lira-demo.js mixed
 *
 * Every run makes its own demo shop and prints its name and its sign-in for the shop portal. It changes no shop that is
 * already there.
 */
import { randomUUID } from 'node:crypto';

import { CodRecordStatus, Prisma, PrismaClient, UserRole, UserStatus } from '@prisma/client';

import { hash } from 'bcrypt';

import type { OrderCurrency } from '../common/money/order-currency';
import { legacyOrderCodStatus } from '../modules/cod/cod-lifecycle';

export type DemoOrder = {
  /** Without it the order gets a demo shop of its own. */
  companyId?: string;
  /** `SYP` makes a row like the ones saved before D-160. */
  currency: OrderCurrency | 'SYP';
  /** Null is a prepaid order. */
  cod: string | null;
  shippingUsd: string;
  packingUsd: string;
  codFeePercent: string;
  /** New lira for one dollar on the day the order was made. */
  estimateRate?: string;
};

const FEES = { shippingUsd: '2.50', packingUsd: '1.00', codFeePercent: '1' };
const lira = (cod: string | null): DemoOrder => ({ ...FEES, currency: 'SYP_NEW', cod, estimateRate: '120' });
const dollars = (cod: string): DemoOrder => ({ ...FEES, currency: 'USD', cod });

export const DEMO_SETS: Record<'example' | 'mixed', DemoOrder[]> = {
  example: [lira('3000')],
  /** COD: 6,500 lira on 5 orders and 90 dollars on 3 orders; one prepaid lira order and one old row. */
  mixed: [
    ...['3000', '2000', '750', '500', '250'].map(lira),
    ...['45.00', '30.00', '15.00'].map(dollars),
    { ...FEES, currency: 'SYP', cod: '450000' },
    lira(null),
  ],
};

export async function createDemoShop(prisma: PrismaClient, label = 'lira'): Promise<{ id: string; name: string }> {
  const tag = randomUUID().slice(0, 6);
  return prisma.company.create({
    data: { name: `Demo ${label} ${tag}`, contactEmail: `demo-${tag}@example.test`, status: 'active' },
    select: { id: true, name: true },
  });
}

/** A delivered order with its COD Available and its fees fixed: ready to settle. */
export async function createDemoOrder(
  prisma: PrismaClient,
  o: DemoOrder,
): Promise<{ omsOrderId: string; outboundOrderId: string; codRecordId: string | null; orderNumber: string }> {
  const companyId = o.companyId ?? (await createDemoShop(prisma)).id;
  const { id: createdBy } = await prisma.user.findFirstOrThrow({
    where: { role: UserRole.super_admin, status: UserStatus.active },
    select: { id: true },
  });
  const now = new Date();
  const cod = o.cod === null ? null : new Prisma.Decimal(o.cod);
  const price = cod ?? new Prisma.Decimal(0);
  const sku = `DEMO-${companyId.slice(0, 8)}`.toUpperCase();

  return prisma.$transaction(async (tx) => {
    const product =
      (await tx.product.findFirst({ where: { companyId, sku }, select: { id: true } })) ??
      (await tx.product.create({ data: { companyId, sku, name: 'Demo product', weightKg: 1 }, select: { id: true } }));
    const line = { productId: product.id, requestedQuantity: 1, lineNumber: 1, unitPrice: price, lineTotal: price };
    const order = {
      companyId,
      destinationAddress: 'Damascus',
      requiredShipDate: now,
      recipientName: 'Demo recipient',
      city: 'دمشق',
      paymentMethod: cod ? ('COD' as const) : ('PREPAID' as const),
      codAmount: cod,
      currency: o.currency,
      shippingFee: o.shippingUsd,
      deliveredAt: now,
      createdBy,
    };
    const outbound = await tx.outboundOrder.create({
      data: { ...order, status: 'delivered', shippedAt: now, lines: { create: { ...line, pickedQuantity: 1, status: 'done' } } },
      select: { id: true },
    });
    const oms = await tx.omsOrder.create({
      data: {
        ...order,
        status: 'delivered',
        outboundOrderId: outbound.id,
        feeEstimateRate: o.estimateRate ?? null,
        ...(cod ? { codStatus: legacyOrderCodStatus(CodRecordStatus.available), codGenerationStatus: 'ok' as const } : {}),
        lines: { create: line },
      },
      select: { id: true, orderNumber: true },
    });
    const record =
      cod &&
      (await tx.codRecord.create({
        data: {
          companyId,
          omsOrderId: oms.id,
          originalAmount: cod,
          currency: o.currency,
          status: 'available',
          availableAt: now,
          accountAmount: o.currency === 'USD' ? cod : null,
          createdBy,
        },
        select: { id: true },
      }));
    await tx.orderFeeSnapshot.create({
      data: {
        companyId,
        orderKind: 'oms_order',
        orderId: oms.id,
        rule: { basePrice: o.packingUsd, missingPlan: false, missingRule: false, unmeasuredLines: 0 },
        weightKg: 1,
        units: 1,
        weightSteps: 0,
        unitSteps: 0,
        fulfillmentFee: o.packingUsd,
        codFeePercent: o.codFeePercent,
      },
    });
    return { omsOrderId: oms.id, outboundOrderId: outbound.id, codRecordId: record?.id ?? null, orderNumber: oms.orderNumber };
  });
}

/** One demo shop with the orders of a set. */
export async function createDemoSet(prisma: PrismaClient, set: keyof typeof DEMO_SETS) {
  const shop = await createDemoShop(prisma, set);
  const orders = [];
  for (const o of DEMO_SETS[set]) orders.push(await createDemoOrder(prisma, { ...o, companyId: shop.id }));
  return { shop, orders };
}

/** The password of the seeded demo users (prisma/seed.ts, README.md). */
const DEMO_PASSWORD = 'demo123';

/** So that a person can read the settlement as the shop. Only `main` makes it: demos, never a real server. */
export async function createDemoLogin(prisma: PrismaClient, shop: { id: string; name: string }): Promise<string> {
  const { email } = await prisma.user.create({
    data: {
      email: `${shop.name.toLowerCase().replace(/\s+/g, '-')}@example.test`,
      passwordHash: await hash(DEMO_PASSWORD, 10),
      fullName: shop.name,
      role: UserRole.client_admin,
      companyId: shop.id,
      status: UserStatus.active,
    },
    select: { email: true },
  });
  return email;
}

/** Why this machine may not get demo data, or null. */
export function demoRefusal(env: Record<string, string | undefined>): string | null {
  if (env.NODE_ENV === 'production') return 'Refused: NODE_ENV is production.';
  if (env.SEED_DEMO_DATA !== 'true') return 'Refused: this is not a demo (SEED_DEMO_DATA is not true).';
  return null;
}

async function main() {
  const set = process.argv[2];
  const refusal = demoRefusal(process.env) ?? (set === 'example' || set === 'mixed' ? null : 'Usage: lira-demo.js example | mixed');
  if (refusal) throw new Error(refusal);
  const prisma = new PrismaClient();
  try {
    const { shop, orders } = await createDemoSet(prisma, set as keyof typeof DEMO_SETS);
    const email = await createDemoLogin(prisma, shop);
    console.log(`Demo shop: ${shop.name}\nShop portal: ${email} / ${DEMO_PASSWORD}\nOrders: ${orders.map((o) => o.orderNumber).join(', ')}`);
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}

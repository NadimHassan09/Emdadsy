/** D-160 database suites. Runs only against a local or CI database, and puts the switch back at the end. */
import { PrismaClient } from '@prisma/client';

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1', 'db', 'postgres'];

export type LiraCtx = { prisma: PrismaClient; queries: () => number };
export type LiraCase = { name: string; run: (ctx: LiraCtx) => Promise<void> };

export async function setOrderCurrency(prisma: PrismaClient, currency: 'USD' | 'SYP_NEW'): Promise<void> {
  await prisma.moneySettings.update({ where: { id: 'default' }, data: { orderCurrency: currency } });
}

/** NEW lira for one dollar, for example 140. Stored as the old pound, like the app does. */
export async function setRate(prisma: PrismaClient, newSypPerUsd: number | null): Promise<void> {
  const manualRate = newSypPerUsd === null ? null : newSypPerUsd * 100;
  await prisma.shippingFxSettings.upsert({
    where: { id: 'default' },
    create: { id: 'default', manualRate },
    update: { manualRate },
  });
}

/** How many SQL statements `fn` runs. */
export async function countQueries(ctx: LiraCtx, fn: () => Promise<unknown>): Promise<number> {
  const before = ctx.queries();
  await fn();
  return ctx.queries() - before;
}

export async function runLiraSuite(title: string, cases: LiraCase[]): Promise<void> {
  const host = new URL(process.env.DATABASE_URL ?? '').hostname.replace(/^\[|\]$/g, '');
  if (!LOCAL_HOSTS.includes(host)) throw new Error(`Refusing to run ${title} against ${host}.`);
  const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] });
  let queries = 0;
  prisma.$on('query', () => (queries += 1));
  const saved = await prisma.moneySettings.findUniqueOrThrow({ where: { id: 'default' } });
  const savedRate = await prisma.shippingFxSettings.findUnique({ where: { id: 'default' } });
  let failed = 0;
  try {
    for (const c of cases) {
      try {
        await c.run({ prisma: prisma as unknown as PrismaClient, queries: () => queries });
        console.log(`ok   ${c.name}`);
      } catch (err) {
        failed += 1;
        console.error(`FAIL ${c.name}\n`, err);
      }
    }
  } finally {
    await setOrderCurrency(prisma as unknown as PrismaClient, saved.orderCurrency === 'SYP_NEW' ? 'SYP_NEW' : 'USD');
    await setRate(prisma as unknown as PrismaClient, savedRate?.manualRate == null ? null : Number(savedRate.manualRate) / 100);
    await prisma.$disconnect();
  }
  console.log(`${title}: ${cases.length - failed} passed, ${failed} failed`);
  if (failed) process.exit(1);
}

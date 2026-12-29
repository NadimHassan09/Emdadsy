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
  const before = await settled(ctx);
  await fn();
  return (await settled(ctx)) - before;
}

/** Prisma reports a query a moment after it is done, so the count is read only when no report came for 150 ms. */
async function settled(ctx: LiraCtx): Promise<number> {
  for (let last = -1; ; ) {
    const now = ctx.queries();
    if (now === last) return now;
    last = now;
    await new Promise((r) => setTimeout(r, 150));
  }
}

/** `LIRA_ONLY="A5"` runs only the cases whose name contains it, while working on them; CI runs all. */
export async function runLiraSuite(title: string, all: LiraCase[], after?: () => Promise<void>): Promise<void> {
  const cases = all.filter((c) => c.name.includes(process.env.LIRA_ONLY ?? ''));
  if (process.env.LIRA_ONLY && !cases.length) throw new Error(`No case matches ${process.env.LIRA_ONLY}.`);
  const host = new URL(process.env.DATABASE_URL ?? '').hostname.replace(/^\[|\]$/g, '');
  if (!LOCAL_HOSTS.includes(host)) throw new Error(`Refusing to run ${title} against ${host}.`);
  const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] });
  let queries = 0;
  // Prisma now and then tests a pooled connection with a bare `SELECT 1` before it uses it: not a query of the program.
  prisma.$on('query', (e) => { if (e.query !== 'SELECT 1') queries += 1; });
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
    await after?.();
    await setOrderCurrency(prisma as unknown as PrismaClient, saved.orderCurrency === 'SYP_NEW' ? 'SYP_NEW' : 'USD');
    await setRate(prisma as unknown as PrismaClient, savedRate?.manualRate == null ? null : Number(savedRate.manualRate) / 100);
    await prisma.$disconnect();
  }
  console.log(`${title}: ${cases.length - failed} passed, ${failed} failed`);
  // The app leaves timers behind; the suite is finished here.
  process.exit(failed ? 1 : 0);
}

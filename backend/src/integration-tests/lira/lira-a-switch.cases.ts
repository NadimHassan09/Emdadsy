/** D-161 (task A3): the one switch that decides the currency of new orders. */
import assert from 'node:assert/strict';

import type { PrismaClient } from '@prisma/client';

import { currentOrderCurrency } from '../../common/money/money-settings';
import { OrderCurrencySwitchService } from '../../modules/money/order-currency-switch.service';
import { keepingRate, rateServices } from './lira-a-rate.cases';
import { countQueries, setOrderCurrency, setRate, type LiraCase } from './lira-harness';

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    return (err as { getResponse?: () => { code?: string } }).getResponse?.().code ?? String(err);
  }
  return 'accepted';
};
const toLira = { to: 'SYP_NEW' as const, typed: 'ليرة', acceptWarnings: true };
const toDollars = { to: 'USD' as const, typed: 'دولار', acceptWarnings: false };

async function world(prisma: PrismaClient, fn: (w: Awaited<ReturnType<typeof build>>) => Promise<void>): Promise<void> {
  await keepingRate(prisma, async () => {
    await setOrderCurrency(prisma, 'USD');
    await setRate(prisma, 138.5);
    await fn(await build(prisma));
  });
}

async function build(prisma: PrismaClient) {
  const base = await rateServices(prisma);
  const service = new OrderCurrencySwitchService(prisma as never, base.rates);
  service.releaseReady = true;
  const waiting = () => prisma.fxRate.create({ data: { source: 'api', newSypPerUsd: 190, status: 'waiting_approval', note: 'x' } });
  return { ...base, service, waiting };
}

/** One connected carrier that may not collect lira, for the time of `fn`. */
async function withDollarCarrier(prisma: PrismaClient, fn: (name: string) => Promise<void>): Promise<void> {
  const code = `LIRA_TEST_${Date.now()}`;
  const provider = await prisma.shippingProvider.create({
    data: { code, name: 'Dollar carrier', liraCodAllowed: false, connection: { create: { status: 'connected' } } },
  });
  try {
    await fn(provider.name);
  } finally {
    await prisma.shippingProviderConnection.deleteMany({ where: { providerId: provider.id } });
    await prisma.shippingProvider.delete({ where: { id: provider.id } });
  }
}

export const liraSwitchCases: LiraCase[] = [
  {
    name: 'A3 1, 5: the right word switches, with who and when and an audit row; the way back is open with lira orders saved',
    run: async ({ prisma }) =>
      world(prisma, async (w) => {
        const before = new Date(Date.now() - 1000);
        const now = await w.service.switchTo(toLira, w.admin);
        assert.deepEqual([now.currency, now.switchedBy], ['SYP_NEW', w.adminName]);
        assert.ok(new Date(now.switchedAt!) >= before);
        assert.equal(await currentOrderCurrency(prisma), 'SYP_NEW');
        assert.deepEqual((await w.audits()).map((a) => [a.action, a.previousState, a.newState]), [
          ['order_currency_switched', { currency: 'USD' }, { currency: 'SYP_NEW' }],
        ]);

        const company = await prisma.company.findFirstOrThrow({ select: { id: true } });
        const order = await prisma.omsOrder.create({
          data: { companyId: company.id, orderNumber: `LIRA-A3-${Date.now()}`, currency: 'SYP_NEW', requiredShipDate: new Date(), codAmount: 3000, createdBy: (w.admin as { id: string }).id } as never,
        });
        try {
          assert.equal((await w.service.switchTo(toDollars, w.admin)).currency, 'USD');
          assert.equal((await prisma.omsOrder.findUniqueOrThrow({ where: { id: order.id } })).currency, 'SYP_NEW');
        } finally {
          await prisma.omsOrder.delete({ where: { id: order.id } });
        }
      }),
  },
  {
    name: 'A3 2: a wrong word, no rate, or a rate that waits: refused with the reason, still dollars',
    run: async ({ prisma }) =>
      world(prisma, async (w) => {
        for (const typed of ['', 'ليره', 'yes', 'دولار', 'SYP']) assert.equal(await codeOf(w.service.switchTo({ ...toLira, typed }, w.admin)), 'WRONG_WORD', typed);
        const row = await w.waiting();
        assert.equal(await codeOf(w.service.switchTo(toLira, w.admin)), 'RATE_WAITING');
        assert.equal((await w.service.status(w.admin)).checklist?.waitingRate, '190');
        await prisma.fxRate.delete({ where: { id: row.id } });
        await setRate(prisma, null);
        assert.equal(await codeOf(w.service.switchTo(toLira, w.admin)), 'NO_RATE');
        assert.equal(await currentOrderCurrency(prisma), 'USD');
        assert.equal((await w.audits()).length, 0);
      }),
  },
  {
    name: 'A3: no rate and a waiting rate never stop the way back to dollars',
    run: async ({ prisma }) =>
      world(prisma, async (w) => {
        await w.service.switchTo(toLira, w.admin);
        await w.waiting();
        await setRate(prisma, null);
        assert.equal((await w.service.switchTo(toDollars, w.admin)).currency, 'USD');
      }),
  },
  {
    name: 'A3: a connected carrier that may not collect lira must be ticked first',
    run: async ({ prisma }) =>
      world(prisma, async (w) =>
        withDollarCarrier(prisma, async (name) => {
          assert.ok((await w.service.status(w.admin)).checklist?.dollarOnlyCarriers.includes(name));
          assert.equal(await codeOf(w.service.switchTo({ ...toLira, acceptWarnings: false }, w.admin)), 'WARNINGS_NOT_ACCEPTED');
          assert.equal(await currentOrderCurrency(prisma), 'USD');
          assert.equal((await w.service.switchTo(toLira, w.admin)).currency, 'SYP_NEW');
        }),
      ),
  },
  {
    name: 'A3 3: two people press at once: one switches, the other reads "already switched"',
    run: async ({ prisma }) =>
      world(prisma, async (w) => {
        const answers = await Promise.all([codeOf(w.service.switchTo(toLira, w.admin)), codeOf(w.service.switchTo(toLira, w.admin))]);
        assert.deepEqual(answers.sort(), ['ALREADY_SWITCHED', 'accepted']);
        assert.equal((await w.audits()).length, 1);
      }),
  },
  {
    name: 'A3 6: in production nothing switches to lira before the release is ready; going back always works',
    run: async ({ prisma }) =>
      world(prisma, async (w) => {
        const env = process.env.NODE_ENV;
        process.env.NODE_ENV = 'production';
        try {
          w.service.releaseReady = false;
          assert.equal(await codeOf(w.service.switchTo(toLira, w.admin)), 'NOT_RELEASED');
          assert.equal((await w.service.status(w.admin)).checklist?.released, false);
          await setOrderCurrency(prisma, 'SYP_NEW');
          assert.equal((await w.service.switchTo(toDollars, w.admin)).currency, 'USD');
        } finally {
          process.env.NODE_ENV = env;
        }
      }),
  },
  {
    name: 'A3 4, 7: only a super admin gets the checklist; a shop gets the currency and nothing else, in one query',
    run: async (ctx) =>
      world(ctx.prisma, async (w) => {
        const manager = await w.service.status({ id: 'x', role: 'wh_manager' } as never);
        assert.deepEqual(Object.keys(manager), ['currency']);
        await setOrderCurrency(ctx.prisma, 'SYP_NEW');
        assert.deepEqual(await w.service.forShop(), { currency: 'SYP_NEW' });
        assert.equal(await countQueries(ctx, () => w.service.forShop()), 1);
      }),
  },
];

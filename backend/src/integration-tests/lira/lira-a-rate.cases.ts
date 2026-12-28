/** D-161 (tasks A1 and A2): the global exchange rate. Typed by hand or read from an API; one rate is in use. */
import assert from 'node:assert/strict';

import type { PrismaClient } from '@prisma/client';

import { AuditLogService } from '../../common/audit/audit-log.service';
import { activeNewSypPerUsd } from '../../common/money/money-settings';
import { FxRatesService } from '../../modules/money/fx-rates.service';
import { ShippingFxService } from '../../modules/shipping/shipping-fx.service';
import { seedAdminId } from '../finance/finance-fixtures';
import type { LiraCase } from './lira-harness';

/** Puts the rate, its settings and its history back as they were. */
export async function keepingRate(prisma: PrismaClient, fn: () => Promise<void>): Promise<void> {
  const settings = await prisma.moneySettings.findUniqueOrThrow({ where: { id: 'default' } });
  const fx = await prisma.shippingFxSettings.findUnique({ where: { id: 'default' } });
  const known = (await prisma.fxRate.findMany({ select: { id: true } })).map((r) => r.id);
  try {
    await fn();
  } finally {
    const { id: _s, updatedAt: _u, ...rest } = settings;
    await prisma.moneySettings.update({ where: { id: 'default' }, data: rest });
    await prisma.shippingFxSettings.upsert({
      where: { id: 'default' },
      create: { id: 'default', manualRate: fx?.manualRate ?? null },
      update: { manualRate: fx?.manualRate ?? null, updatedByUserId: fx?.updatedByUserId ?? null },
    });
    await prisma.fxRate.deleteMany({ where: { id: { notIn: known } } });
  }
}

export async function rateServices(prisma: PrismaClient) {
  // The real audit log: a row it cannot store stops the change, so a stand-in here would hide that.
  const audit = new AuditLogService(prisma as never, new Proxy({}, { get: () => () => undefined }) as never);
  const all = () =>
    prisma.$queryRaw<Array<{ id: string; action: string; previousState: unknown; newState: unknown }>>`
      SELECT id, action, previous_state AS "previousState", new_state AS "newState" FROM audit_logs
      WHERE resource_type = 'money_settings' ORDER BY created_at, id`;
  const old = new Set((await all()).map((a) => a.id));
  const audits = async () => (await all()).filter((a) => !old.has(a.id));
  const rates = new FxRatesService(prisma as never, audit as never);
  const id = await seedAdminId(prisma);
  const row = await prisma.user.findUniqueOrThrow({ where: { id } });
  const admin = { id, email: row.email, role: 'super_admin', companyId: null } as never;
  return { rates, audit, audits, admin, adminName: row.fullName };
}

const stored = async (prisma: PrismaClient) =>
  (await prisma.shippingFxSettings.findUniqueOrThrow({ where: { id: 'default' } })).manualRate?.toFixed(6) ?? null;
const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    return (err as { getResponse?: () => { code?: string } }).getResponse?.().code ?? String(err);
  }
  return 'accepted';
};

export const liraRateCases: LiraCase[] = [
  {
    name: 'A1 1, 7: 138.50 typed by hand is stored as 13850, with who and when, and everybody reads 138.5',
    run: async ({ prisma }) =>
      keepingRate(prisma, async () => {
        const { rates, admin, adminName, audits } = await rateServices(prisma);
        const before = new Date(Date.now() - 5000);
        const view = await rates.saveManual('138.50', admin, { confirmBigChange: true });
        assert.equal(await stored(prisma), '13850.000000');
        assert.equal((await activeNewSypPerUsd(prisma))?.toString(), '138.5');
        assert.deepEqual(
          { ...view, since: null },
          { newSypPerUsd: '138.5', source: 'manual', sourceName: null, since: null, mode: 'manual', setBy: adminName },
        );
        assert.ok(new Date(view.since) >= before);
        const [newest] = await rates.history();
        assert.deepEqual([newest.newSypPerUsd, newest.source, newest.status, newest.by, newest.inUse], ['138.5', 'manual', 'usable', adminName, true]);
        assert.equal((await audits()).length, 1, 'one audit row');
        assert.deepEqual(await rates.current(), view);
      }),
  },
  {
    name: 'A1 2: a number outside the limits is refused and nothing changes',
    run: async ({ prisma }) =>
      keepingRate(prisma, async () => {
        const { rates, admin, audits } = await rateServices(prisma);
        await rates.saveManual('138.50', admin, { confirmBigChange: true });
        const rows = await prisma.fxRate.count();
        for (const typed of ['13850', '19.99', '2001', '-5', '0', '', 'abc', '١٣٨']) {
          assert.equal(await codeOf(rates.saveManual(typed, admin, { confirmBigChange: true })), 'RATE_RANGE', typed);
        }
        assert.equal(await prisma.fxRate.count(), rows);
        assert.equal(await stored(prisma), '13850.000000');
        assert.equal((await audits()).length, 1);
      }),
  },
  {
    name: 'A1 3: more than 25% away is saved only after "Yes, this is right"',
    run: async ({ prisma }) =>
      keepingRate(prisma, async () => {
        const { rates, admin } = await rateServices(prisma);
        await rates.saveManual('138.50', admin, { confirmBigChange: true });
        assert.equal(await codeOf(rates.saveManual('185', admin)), 'RATE_BIG_CHANGE');
        assert.equal(await stored(prisma), '13850.000000');
        await rates.saveManual('185', admin, { confirmBigChange: true });
        assert.equal(await stored(prisma), '18500.000000');
      }),
  },
  {
    name: 'A1 5: the same rate again is a new line in the history and changes nothing else',
    run: async ({ prisma }) =>
      keepingRate(prisma, async () => {
        const { rates, admin } = await rateServices(prisma);
        await rates.saveManual('138.50', admin, { confirmBigChange: true });
        const rows = await prisma.fxRate.count();
        await rates.saveManual('138.5', admin);
        assert.equal(await prisma.fxRate.count(), rows + 1);
        assert.equal(await stored(prisma), '13850.000000');
        assert.equal((await rates.history()).filter((r) => r.inUse).length, 1, 'only one line is in use');
      }),
  },
  {
    name: 'A1 6: two super admins at the same moment leave one rate in use, and it is the stored one',
    run: async ({ prisma }) =>
      keepingRate(prisma, async () => {
        const { rates, admin } = await rateServices(prisma);
        await rates.saveManual('140', admin, { confirmBigChange: true });
        const rows = await prisma.fxRate.count();
        for (let i = 0; i < 5; i++) await Promise.all([rates.saveManual('141', admin), rates.saveManual('142', admin)]);
        assert.equal(await prisma.fxRate.count(), rows + 10);
        const settings = await prisma.moneySettings.findUniqueOrThrow({ where: { id: 'default' } });
        const active = await prisma.fxRate.findUniqueOrThrow({ where: { id: settings.activeRateId! } });
        assert.equal(active.newSypPerUsd.times(100).toFixed(6), await stored(prisma));
      }),
  },
  {
    name: 'A1 8: an admin tab from before the release sends 14500 and means 145; 145 sent the old way is refused',
    run: async ({ prisma }) =>
      keepingRate(prisma, async () => {
        const { rates, admin } = await rateServices(prisma);
        await rates.saveManual('140', admin, { confirmBigChange: true });
        const old = new ShippingFxService(prisma as never, rates);
        const view = await old.saveManual(14500, admin);
        assert.equal(await stored(prisma), '14500.000000');
        assert.equal(view.manualRate, 14500, 'the old tab still reads the old way');
        assert.equal((await rates.current())?.newSypPerUsd, '145');
        assert.equal(await codeOf(old.saveManual(145, admin)), 'RATE_RANGE');
        assert.equal(await codeOf(old.saveManual(20000, admin)), 'RATE_BIG_CHANGE', 'an old tab cannot answer the question');
        assert.equal(await stored(prisma), '14500.000000');
      }),
  },
  {
    name: 'A1: no rate, and a rate that an older program version wrote by itself, are both told as they are',
    run: async ({ prisma }) =>
      keepingRate(prisma, async () => {
        const { rates, admin } = await rateServices(prisma);
        await rates.saveManual('140', admin, { confirmBigChange: true });
        await prisma.shippingFxSettings.update({ where: { id: 'default' }, data: { manualRate: 15000 } });
        const view = await rates.current();
        assert.deepEqual([view?.newSypPerUsd, view?.source, view?.setBy], ['150', 'manual', null]);
        await prisma.shippingFxSettings.update({ where: { id: 'default' }, data: { manualRate: null } });
        assert.equal(await rates.current(), null);
        await rates.saveManual('185', admin);
        assert.equal((await rates.current())?.newSypPerUsd, '185', 'the first rate has nothing to be compared with');
      }),
  },
];

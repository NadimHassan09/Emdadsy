/** D-161 (task A2): the rate read from the Central Bank or an own API. No network: `read` is replaced. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

import type { PrismaClient } from '@prisma/client';

import { EncryptionService } from '../../common/crypto/encryption.service';
import { activeNewSypPerUsd } from '../../common/money/money-settings';
import { NotificationsService } from '../../modules/notifications/notifications.service';
import { RateApiError } from '../../modules/money/rate-api.error';
import { RateApiService } from '../../modules/money/rate-api.service';
import type { RateApi } from '../../modules/money/rate-api';
import { keepingRate, rateServices } from './lira-a-rate.cases';
import type { LiraCase } from './lira-harness';

type Reading = { newSypPerUsd: string; date: string | null };
const KEY = 'top-secret-key';
const OWN = { kind: 'custom' as const, name: 'My service', url: 'https://rates.example.com/latest', path: 'rates.SYP' };
const DAY = 24 * 60 * 60 * 1000;

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    return (err as { getResponse?: () => { code?: string } }).getResponse?.().code ?? String(err);
  }
  return 'accepted';
};

async function world(prisma: PrismaClient, fn: (w: Awaited<ReturnType<typeof build>>) => Promise<void>): Promise<void> {
  const from = new Date();
  try {
    await keepingRate(prisma, async () => {
      const w = await build(prisma);
      await w.rates.saveManual('145', w.admin, { confirmBigChange: true });
      await fn(w);
    });
  } finally {
    await prisma.notification.deleteMany({ where: { type: { startsWith: 'admin_rate_' }, createdAt: { gte: from } } });
  }
}

async function build(prisma: PrismaClient) {
  const base = await rateServices(prisma);
  const secret = randomBytes(32).toString('base64');
  const encryption = new EncryptionService({ get: (k: string) => (k === 'CREDENTIALS_ENCRYPTION_KEY' ? secret : undefined) } as never);
  const realtime = new Proxy({}, { get: () => () => undefined });
  const notifications = new NotificationsService(prisma as never, realtime as never);
  const api = new RateApiService(prisma as never, base.rates, encryption, notifications);
  const asked: RateApi[] = [];
  /** What the service on the internet answers from now on. */
  const answers = (next: Reading | Error | (() => Promise<Reading>)) => {
    api.read = async (a) => {
      asked.push(a);
      if (typeof next === 'function') return next();
      if (next instanceof Error) throw next;
      return next;
    };
  };
  const bank = (rate: string, date = '2026-12-27') => answers({ newSypPerUsd: rate, date });
  const inUse = async () => (await activeNewSypPerUsd(prisma))?.toString() ?? null;
  const turnOn = async (rate: string, date?: string) => {
    bank(rate, date);
    await api.setMode({ mode: 'api', expectedRate: rate }, base.admin);
  };
  const notices = (type: string) => prisma.notification.count({ where: { type, userId: (base.admin as { id: string }).id } });
  return { ...base, api, asked, answers, bank, inUse, turnOn, notices, encryption };
}

export const liraRateApiCases: LiraCase[] = [
  {
    name: 'A2: the Central Bank is read every hour, another service every 3 hours (LiraScope allows 300 reads a month)',
    run: async ({ prisma }) =>
      world(prisma, async (w) => {
        const day = async () => {
          const before = w.asked.length;
          for (let h = 0; h < 24; h++) await w.api.scheduledCheck(new Date(Date.UTC(2026, 11, 28, h, 10)));
          return w.asked.length - before;
        };
        assert.equal(await day(), 0, 'by hand: nothing is read');
        await w.turnOn('145');
        assert.equal(await day(), 24);
        w.answers({ newSypPerUsd: '145', date: null });
        await w.api.save(OWN, w.admin);
        assert.equal(await day(), 8);
      }),
  },
  {
    name: 'A2 10, 11: turning to the API asks with the number it says; turning back keeps the last rate',
    run: async ({ prisma }) =>
      world(prisma, async (w) => {
        w.bank('138.50');
        assert.equal(await codeOf(w.api.setMode({ mode: 'api' }, w.admin)), 'RATE_EXPECTED');
        assert.equal(await codeOf(w.api.setMode({ mode: 'api', expectedRate: '140' }, w.admin)), 'RATE_MOVED');
        assert.deepEqual([await w.inUse(), (await w.rates.current())?.mode], ['145', 'manual'], 'asked, not answered: nothing moved');

        await w.api.setMode({ mode: 'api', expectedRate: '138.50' }, w.admin);
        const view = await w.rates.current();
        assert.deepEqual([view?.newSypPerUsd, view?.source, view?.mode, view?.setBy], ['138.5', 'cbs_bulletin', 'api', w.adminName]);

        await w.api.setMode({ mode: 'manual' }, w.admin);
        assert.deepEqual([await w.inUse(), (await w.rates.current())?.mode], ['138.5', 'manual']);
        w.bank('150', '2026-12-28');
        assert.equal((await w.api.check(null)).result, 'off', 'by hand: nothing is read');
        assert.equal(await w.inUse(), '138.5');
      }),
  },
  {
    name: 'A2 10: when the API cannot be read, the switch stays where it was',
    run: async ({ prisma }) =>
      world(prisma, async (w) => {
        w.answers(new RateApiError('unreachable', 'down'));
        assert.equal(await codeOf(w.api.setMode({ mode: 'api', expectedRate: '138.50' }, w.admin)), 'RATE_API_UNREACHABLE');
        assert.deepEqual([await w.inUse(), (await w.rates.current())?.mode], ['145', 'manual']);
      }),
  },
  {
    name: 'A2 8: a real jump of 10.2% is used at once; the same number again adds nothing to the history',
    run: async ({ prisma }) =>
      world(prisma, async (w) => {
        await w.turnOn('122.50', '2026-12-20');
        w.bank('135.00', '2026-12-21');
        assert.equal((await w.api.check(null)).result, 'changed');
        assert.equal(await w.inUse(), '135');
        const rows = await prisma.fxRate.count();
        assert.equal((await w.api.check(null)).result, 'same');
        assert.equal(await prisma.fxRate.count(), rows);
        assert.equal((await w.rates.current())?.setBy, null, 'nobody typed it');
      }),
  },
  {
    name: 'A2 9: 138.50 then 175 waits, tells the super admins once, and is used only when accepted',
    run: async ({ prisma }) =>
      world(prisma, async (w) => {
        await w.turnOn('138.50');
        w.bank('175.00', '2026-12-28');
        for (let i = 0; i < 3; i++) assert.equal((await w.api.check(null)).result, 'waiting');
        assert.equal(await w.inUse(), '138.5');
        assert.equal(await w.notices('admin_rate_waiting'), 1);
        const waiting = (await w.api.settings()).waiting!;
        assert.equal(waiting.newSypPerUsd, '175');
        assert.equal(await prisma.fxRate.count({ where: { status: 'waiting_approval' } }), 1);

        await w.api.decide(waiting.id, 'approve', w.admin);
        assert.deepEqual([await w.inUse(), (await w.rates.current())?.setBy], ['175', w.adminName]);
        assert.equal((await w.api.settings()).waiting, null);
        assert.equal(await codeOf(w.api.decide(waiting.id, 'refuse', w.admin)), 'RATE_NOT_WAITING');
      }),
  },
  {
    name: 'A2 9: a refused rate is not asked about again; the next bulletin is',
    run: async ({ prisma }) =>
      world(prisma, async (w) => {
        await w.turnOn('138.50');
        w.bank('175.00', '2026-12-28');
        await w.api.check(null);
        await w.api.decide((await w.api.settings()).waiting!.id, 'refuse', w.admin);
        assert.equal((await w.api.check(null)).result, 'same');
        assert.equal((await w.api.settings()).waiting, null);
        assert.equal(await w.inUse(), '138.5');

        w.bank('176.00', '2026-12-29');
        await w.api.check(null);
        w.bank('140.00', '2026-12-30');
        assert.equal((await w.api.check(null)).result, 'changed');
        assert.deepEqual([await w.inUse(), (await w.api.settings()).waiting], ['140', null], 'the older question is over');
      }),
  },
  {
    name: 'A2 9: an own API works the same way, and typing a rate by hand ends the question',
    run: async ({ prisma }) =>
      world(prisma, async (w) => {
        w.answers({ newSypPerUsd: '138.50', date: null });
        await w.api.save(OWN, w.admin);
        await w.api.setMode({ mode: 'api', expectedRate: '138.5' }, w.admin);
        assert.deepEqual([(await w.rates.current())?.source, (await w.rates.current())?.sourceName], ['api', 'My service']);
        w.answers({ newSypPerUsd: '180', date: null });
        await w.api.check(null);
        await w.api.check(null);
        assert.equal(await prisma.fxRate.count({ where: { status: 'waiting_approval' } }), 1);
        await w.api.decide((await w.api.settings()).waiting!.id, 'refuse', w.admin);
        assert.equal((await w.api.check(null)).result, 'same', 'refused: the same number is not asked again');
        w.answers({ newSypPerUsd: '190', date: null });
        assert.equal((await w.api.check(null)).result, 'waiting');
        await w.rates.saveManual('150', w.admin);
        assert.deepEqual([await w.inUse(), (await w.api.settings()).waiting, (await w.api.settings()).mode], ['150', null, 'manual']);
      }),
  },
  {
    name: 'A2 12: a dead, slow or too big answer is stored and shown, and the rate stays; one notice after 5 days',
    run: async ({ prisma }) =>
      world(prisma, async (w) => {
        await w.turnOn('138.50');
        for (const code of ['unreachable', 'timeout', 'too_big', 'page_changed'] as const) {
          w.answers(new RateApiError(code, 'x'));
          assert.equal((await w.api.check(null)).result, 'failed');
          assert.equal((await w.api.settings()).error, code);
          assert.equal(await w.inUse(), '138.5');
        }
        assert.equal(await w.notices('admin_rate_silent'), 0, 'a bad hour is no reason to call anybody');
        const old = (days: number) => prisma.moneySettings.update({ where: { id: 'default' }, data: { rateApiCheckedAt: new Date(Date.now() - days * DAY) } });
        await old(4.9);
        await w.api.check(null);
        assert.equal(await w.notices('admin_rate_silent'), 0);
        await old(5.1);
        await w.api.check(null);
        await w.api.check(null);
        assert.equal(await w.notices('admin_rate_silent'), 1, 'once');
        w.bank('138.50');
        assert.equal((await w.api.check(null)).result, 'same');
        assert.equal((await w.api.settings()).error, null, 'a good answer clears the message');
      }),
  },
  {
    name: 'A2 13: two servers that read at the same moment write one history row',
    run: async ({ prisma }) =>
      world(prisma, async (w) => {
        await w.turnOn('138.50');
        const rows = await prisma.fxRate.count();
        w.bank('140.00', '2026-12-28');
        await Promise.all([w.api.check(null), w.api.check(null), w.api.check(null)]);
        assert.equal(await prisma.fxRate.count(), rows + 1);
        w.bank('190.00', '2026-12-29');
        await Promise.all([w.api.check(null), w.api.check(null), w.api.check(null)]);
        assert.equal(await prisma.fxRate.count(), rows + 2);
        assert.equal(await w.notices('admin_rate_waiting'), 1);
      }),
  },
  {
    name: 'A2: somebody turns to "by hand" while the API is still answering: the answer is thrown away',
    run: async ({ prisma }) =>
      world(prisma, async (w) => {
        await w.turnOn('138.50');
        w.answers(async () => {
          await w.rates.saveManual('142', w.admin);
          return { newSypPerUsd: '139.00', date: '2026-12-28' };
        });
        assert.equal((await w.api.check(null)).result, 'off');
        assert.deepEqual([await w.inUse(), (await w.rates.current())?.mode], ['142', 'manual']);
      }),
  },
  {
    name: 'A2 14: an order made at 120 keeps 120 whatever the API brings',
    run: async ({ prisma }) =>
      world(prisma, async (w) => {
        const company = await prisma.company.findFirstOrThrow({ select: { id: true } });
        const order = await prisma.omsOrder.create({
          data: {
            companyId: company.id,
            orderNumber: `LIRA-A2-${Date.now()}`,
            currency: 'SYP_NEW',
            requiredShipDate: new Date(),
            feeEstimateRate: 120,
            shippingFee: 2.5,
            codAmount: 3000,
            createdBy: (w.admin as { id: string }).id,
          } as never,
        });
        try {
          await w.turnOn('140');
          const after = await prisma.omsOrder.findUniqueOrThrow({ where: { id: order.id } });
          assert.deepEqual([after.feeEstimateRate?.toString(), after.updatedAt], ['120', order.updatedAt]);
        } finally {
          await prisma.omsOrder.delete({ where: { id: order.id } });
        }
      }),
  },
  {
    name: 'A2 15: the key is stored encrypted, is in no answer and no audit row, and never goes to another address',
    run: async ({ prisma }) =>
      world(prisma, async (w) => {
        w.answers({ newSypPerUsd: '138.50', date: null });
        const saved = await w.api.save({ ...OWN, keyHeader: 'X-Api-Key', key: KEY }, w.admin);
        assert.deepEqual([saved.hasKey, saved.keyHeader], [true, 'X-Api-Key']);
        const row = await prisma.moneySettings.findUniqueOrThrow({ where: { id: 'default' } });
        assert.ok(row.rateApiKeyEnc && !row.rateApiKeyEnc.includes(KEY));
        assert.equal(w.encryption.decrypt(row.rateApiKeyEnc), KEY);
        const seen = JSON.stringify([saved, await w.api.settings(), await w.rates.history(), await w.audits()]);
        assert.ok(!seen.includes(KEY) && !seen.includes(row.rateApiKeyEnc));

        // Saved again without the key, at the same address: the saved key is used.
        await w.api.save({ ...OWN, path: 'rates.SYR', keyHeader: 'X-Api-Key' }, w.admin);
        assert.equal((w.asked.at(-1) as { key?: string }).key, KEY);
        // Another address: the key must be typed again, and nothing was asked there.
        const asked = w.asked.length;
        const moved = { ...OWN, url: 'https://evil.example.com/latest', keyHeader: 'X-Api-Key' };
        assert.equal(await codeOf(w.api.test(moved)), 'RATE_KEY_NEEDED');
        assert.equal(await codeOf(w.api.save(moved, w.admin)), 'RATE_KEY_NEEDED');
        assert.equal(w.asked.length, asked);
        // Some services take the key in the address; the audit log is read by more roles than the settings.
        await w.api.save({ ...OWN, url: `${OWN.url}?apikey=${KEY}` }, w.admin);
        assert.ok(!JSON.stringify(await w.audits()).includes(KEY));
        // Without a key header the key is forgotten.
        assert.equal((await w.api.save(OWN, w.admin)).hasKey, false);
      }),
  },
  {
    name: 'A2 4 to 6: nothing is saved before a good test; old lira says the divided number',
    run: async ({ prisma }) =>
      world(prisma, async (w) => {
        w.answers(new RateApiError('no_value', 'x'));
        assert.equal(await codeOf(w.api.test(OWN)), 'RATE_API_NO_VALUE');
        assert.equal(await codeOf(w.api.save(OWN, w.admin)), 'RATE_API_NO_VALUE');
        assert.equal((await w.api.settings()).kind, 'central_bank');
        w.answers(new RateApiError('old_lira', 'x', '129.83'));
        await assert.rejects(w.api.test(OWN), (err: { getResponse(): { fields: object } }) => {
          assert.deepEqual(err.getResponse().fields, { dividedRate: '129.83' });
          return true;
        });
        w.answers({ newSypPerUsd: '129.83', date: null });
        assert.deepEqual(await w.api.test({ ...OWN, oldLira: true }), { newSypPerUsd: '129.83', date: null });
        assert.equal((await w.api.save({ ...OWN, oldLira: true }, w.admin)).oldLira, true);
        assert.equal(await w.inUse(), '145', 'saving an address does not change the rate while the switch is by hand');
      }),
  },
  {
    name: 'A2: another source while the switch is on "from an API" is read at once, with the 25% question',
    run: async ({ prisma }) =>
      world(prisma, async (w) => {
        await w.turnOn('138.50');
        w.answers({ newSypPerUsd: '200', date: null });
        assert.equal((await w.api.save(OWN, w.admin)).waiting?.newSypPerUsd, '200');
        assert.equal(await w.inUse(), '138.5');
        w.answers({ newSypPerUsd: '139', date: null });
        await w.api.save({ ...OWN, name: 'Second' }, w.admin);
        assert.deepEqual([await w.inUse(), (await w.rates.current())?.sourceName], ['139', 'Second']);
      }),
  },
];

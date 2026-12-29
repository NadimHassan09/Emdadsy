/** D-180 (task B10): what the shop reads of a settlement with SYP, on its own portal and in its messages. */
import assert from 'node:assert/strict';

import { compare } from 'bcrypt';

import type { ClientPrincipal } from '../../common/auth/client-principal.types';
import { ClientSettlementsController } from '../../modules/settlements/client-settlements.controller';
import { SettlementClientPdfService } from '../../modules/settlements/settlement-client-pdf';
import { createDemoLogin, createDemoOrder, createDemoSet, createDemoShop } from '../../scripts/lira-demo';
import { at } from './lira-a-create.cases';
import type { LiraWorld } from './lira-app';
import { textOf } from './lira-b.cases';
import { build, example, ORDER, service, type Detail } from './lira-b2.cases';
import { countQueries, setRate, type LiraCase } from './lira-harness';

const issue = (w: LiraWorld, s: Detail) =>
  service(w).issue(w.admin, s.id, s.rate ? { expectedNetSyp: s.parts.find((p) => p.currency === 'SYP_NEW')!.net, expectedRate: s.rate.newSypPerUsd } : {});
const portal = (w: LiraWorld) => w.app.get(ClientSettlementsController, { strict: false });
const clientOf = (w: LiraWorld, shop: { id: string; name: string }) => ({ id: w.admin.id, companyId: shop.id, companyName: shop.name }) as unknown as ClientPrincipal;
const messages = async (w: LiraWorld, companyId: string) =>
  (await w.prisma.notification.findMany({ where: { companyId, referenceType: 'settlement' }, orderBy: { createdAt: 'asc' } })).map((n) => n.body);
const keysOf = (v: unknown): string[] =>
  v && typeof v === 'object' && !(v instanceof Date) ? Object.entries(v).flatMap(([k, x]) => [...(Array.isArray(v) ? [] : [k]), ...keysOf(x)]) : [];
/** Collects what a download writes. */
function answer() {
  const got: { body?: unknown } = {};
  return { got, res: { setHeader: () => undefined, send: (body: unknown) => void (got.body = body) } as never };
}

export const liraShopCases: LiraCase[] = [
  {
    name: 'B10 1, 2, 3, 5: the shop opens its SYP settlement: page, list, CSV, PDF and message, and nowhere a dollar, a rate or a database code',
    run: at('USD', 120, async (w) => {
      const { shop, draft } = await example(w);
      await setRate(w.prisma, 137);
      const s = await issue(w, await service(w).refresh(w.admin, draft.id));
      const client = clientOf(w, shop);
      const page = await portal(w).get(client, s.id);
      const [part] = page.parts;
      assert.deepEqual([page.parts.length, part.currency, part.codTotal, part.chargesTotal, part.net, part.whoOwes, part.paid], [1, 'SYP', '3000', '510', '2490', 'emdad_owes_client', false]);
      assert.deepEqual([page.net, page.codTotal, page.whoOwes, page.statement], [null, null, null, null]);
      assert.deepEqual([part.statement.fees.shipping, part.statement.fees.codFee, part.statement.fees.fulfillment], ['340', '30', '140']);
      assert.deepEqual([page.lines[0].currency, page.lines[0].codAmount], ['SYP', '3000']);

      const list = await portal(w).list(client);
      assert.deepEqual(list.items.map((i) => [i.id, i.net, i.parts.map((p) => [p.currency, p.net])]), [[s.id, null, [['SYP', '2490']]]]);
      assert.deepEqual(keysOf([page, list]).filter((k) => /usd|rate/i.test(k)), []);
      assert.ok(!page.events.some((e) => /rate/.test(e.action)));

      const csv = answer();
      await portal(w).export(client, s.id, 'csv', csv.res);
      const pdf = answer();
      let html = '';
      const papers = w.app.get(SettlementClientPdfService, { strict: false }) as unknown as { pdf: { renderHtml: (h: string) => Promise<Buffer> } };
      const real = papers.pdf.renderHtml;
      papers.pdf.renderHtml = async (h) => ((html = h), Buffer.from('%PDF'));
      try {
        await portal(w).pdf(client, s.id, 'ar', pdf.res);
      } finally {
        papers.pdf.renderHtml = real;
      }
      assert.ok(pdf.got.body && html.includes('2,490'));
      const body = html.slice(html.indexOf('<body>')).replace(/src="[^"]*"/g, '');
      const told = await messages(w, shop.id);
      assert.deepEqual(told, [`Settlement ${s.number} is ready to review: Emdad owes you 2,490 SYP.`]);
      const all = textOf([page, list, String(csv.got.body), body, told]);
      assert.doesNotMatch(all, /\$|USD|دولار|SYP_NEW|\b137\b|\b120\b|\b2\.50?\b|3\.33/);
    }),
  },
  {
    name: 'B10 10, 11, 12: SYP and dollars: two parts, SYP first; the message has both; paying one names only that one',
    run: at('USD', 140, async (w) => {
      const { shop } = await createDemoSet(w.prisma, 'mixed');
      const s = await issue(w, await build(w, shop.id));
      const client = clientOf(w, shop);
      const read = () => portal(w).get(client, s.id);
      const [syp, usd] = (await read()).parts;
      assert.deepEqual([syp.currency, syp.codTotal, syp.statement.overview.lineCount, usd.currency, usd.codTotal, usd.statement.overview.lineCount], ['SYP', '6500', 6, 'USD', '90.00', 3]);
      assert.doesNotMatch(textOf([await read(), await portal(w).list(client)]), /6,?590/);
      const abs = (net: string) => net.replace('-', '');
      const [first] = await messages(w, shop.id);
      assert.ok(first.includes(`${Number(abs(syp.net)).toLocaleString('en-US')} SYP`) && first.includes(`$${abs(usd.net)}`), first);

      await service(w).settle(w.admin, s.id, { paymentReference: 'R-1', currency: 'SYP' });
      const half = await read();
      assert.deepEqual([half.status, half.parts.map((p) => [p.currency, p.paid, p.paymentReference])], ['issued', [['SYP', true, 'R-1'], ['USD', false, null]]]);
      const second = (await messages(w, shop.id))[1];
      assert.match(second, /^The SYP part of settlement \S+ is paid \(payment reference R-1\): /);
      assert.doesNotMatch(second, /\$/);

      await service(w).settle(w.admin, s.id, { paymentReference: 'R-2', currency: 'USD' });
      const done = await read();
      assert.deepEqual([done.status, done.parts.map((p) => p.paymentReference)], ['settled', ['R-1', 'R-2']]);
      const third = (await messages(w, shop.id))[2];
      assert.match(third, /^The dollar part of settlement \S+ is paid \(payment reference R-2\): /);
      assert.doesNotMatch(third, /SYP/);
    }),
  },
  {
    name: 'B10: a cancelled SYP settlement stays visible, in SYP; a draft and another shop\'s settlement are never shown',
    run: at('USD', 140, async (w) => {
      const { shop, draft } = await example(w);
      const client = clientOf(w, shop);
      assert.deepEqual((await portal(w).list(client)).items, []);
      await assert.rejects(portal(w).get(client, draft.id), /not found/);
      await issue(w, draft);
      await assert.rejects(portal(w).get(clientOf(w, await createDemoShop(w.prisma, 'b10')), draft.id), /not found/);
      await service(w).cancel(w.admin, draft.id, 'agreed with the shop');
      const page = await portal(w).get(client, draft.id);
      const [row] = (await portal(w).list(client)).items;
      for (const x of [page, row]) assert.deepEqual([x.status, x.net, x.parts.map((p) => [p.currency, p.net])], ['cancelled', null, [['SYP', '0']]]);
    }),
  },
  {
    name: 'B10 6: a dollar settlement answers as before: the same fields and amounts',
    run: at('USD', null, async (w) => {
      const shop = await createDemoShop(w.prisma, 'b10');
      await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id, currency: 'USD', cod: '100', estimateRate: undefined });
      const s = await issue(w, await build(w, shop.id));
      const page = await portal(w).get(clientOf(w, shop), s.id);
      assert.deepEqual([page.codTotal, page.net, page.whoOwes, page.statement?.summary.net], ['100.00', page.statement?.overview.net, 'emdad_owes_client', page.net]);
      assert.deepEqual(await messages(w, shop.id), [`Settlement ${s.number} is ready to review: Emdad owes you $${page.net}.`]);
    }),
  },
  {
    name: 'B10: a practice shop has a sign-in for the shop portal, of that shop alone',
    run: at('USD', 140, async (w) => {
      const shop = await createDemoShop(w.prisma, 'b10');
      const user = await w.prisma.user.findUniqueOrThrow({ where: { email: await createDemoLogin(w.prisma, shop) } });
      assert.deepEqual([user.role, user.companyId, user.status, await compare('demo123', user.passwordHash!)], ['client_admin', shop.id, 'active', true]);
    }),
  },
  {
    name: 'B10: staff get the same paper and the file of a SYP settlement, also of a draft',
    run: at('USD', 140, async (w) => {
      const { draft } = await example(w);
      const { copy } = await service(w).clientPdfData(w.admin, draft.id);
      assert.deepEqual(copy.parts.map((p) => [p.currency, p.net]), [['SYP_NEW', '2480']]);
      assert.doesNotMatch(textOf(copy), /carrier|margin|usd|\brate/i);
      assert.match(String((await service(w).exportOne(w.admin, draft.id, 'csv')).body), /,SYP/);
    }),
  },
  {
    name: 'B10 speed: the shop\'s page takes no more questions with SYP than with dollars; its list one more, whatever its length',
    run: at('USD', 140, async (w, ctx) => {
      const made: Array<{ client: ClientPrincipal; s: Detail }> = [];
      for (const currency of ['USD', 'SYP_NEW'] as const) {
        const shop = await createDemoShop(w.prisma, 'b10');
        await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id, currency, cod: '100', estimateRate: currency === 'USD' ? undefined : '120' });
        made.push({ client: clientOf(w, shop), s: await issue(w, await build(w, shop.id)) });
      }
      const own = new ClientSettlementsController(w.prisma as never, null as never);
      const count = async ({ client, s }: { client: ClientPrincipal; s: Detail }) => [await countQueries(ctx, () => own.get(client, s.id)), await countQueries(ctx, () => own.list(client))];
      const [dollars, lira] = [await count(made[0]), await count(made[1])];
      console.log(`     queries: page ${dollars[0]} in dollars, ${lira[0]} in SYP; list ${dollars[1]} and ${lira[1]}`);
      assert.ok(dollars[0] > 0 && lira[0] <= dollars[0] && lira[1] <= dollars[1], JSON.stringify([dollars, lira]));
    }),
  },
];

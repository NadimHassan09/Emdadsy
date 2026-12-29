/**
 * Milestone 11 (settlement pages) cases of the finance database suite: the dashboard buckets, the
 * client notifications, the exports, the client statement and the COD settled link. Built on the
 * Milestone 10 fixtures (throwaway companies, archived afterwards: settlements are never deleted).
 */
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';

import { Prisma, PrismaClient } from '@prisma/client';

import { settlementFixtures } from './finance-m10a.cases';

type Case = { name: string; run: () => Promise<void> };

const D = (v: string | number) => new Prisma.Decimal(v);

export function m11Cases(prisma: PrismaClient): Case[] {
  const { settlements, cod, client, admin, switchOn, newCompany, availableCodOrder, clientOf } = settlementFixtures(prisma);

  /** A COD of the company in the given status (no settlement). */
  async function codIn(companyId: string, status: 'pending' | 'invalidated', amount: string) {
    const o = await availableCodOrder(companyId, amount);
    await prisma.codRecord.update({
      where: { id: o.codRecordId },
      data: status === 'invalidated' ? { status, invalidatedAt: new Date(), invalidationReason: 'test' } : { status, availableAt: null },
    });
    return o;
  }

  return [
    {
      name: 'FIN-0121 the dashboard puts each COD in one bucket and splits Issued nets by who owes',
      run: () =>
        switchOn(async () => {
          const c = await newCompany();
          try {
            const user = await admin();
            const free = await availableCodOrder(c.companyId, '30.00');
            const onDraft = await availableCodOrder(c.companyId, '10.00');
            const onIssued = await availableCodOrder(c.companyId, '20.00');
            await codIn(c.companyId, 'pending', '7.00');
            await codIn(c.companyId, 'invalidated', '100.00');
            void free;

            const draft = await settlements.createDraft(user, { companyId: c.companyId });
            await settlements.addItems(user, draft.id, [onDraft.ref]);
            const issued = await settlements.createDraft(user, { companyId: c.companyId });
            await settlements.addItems(user, issued.id, [onIssued.ref]);
            await settlements.issue(user, issued.id);
            const owes = await settlements.createDraft(user, { companyId: c.companyId });
            await settlements.addCustomLine(user, owes.id, { description: 'Storage', amount: '-15', reason: 'pallets' });
            await settlements.issue(user, owes.id);

            const d = await settlements.dashboard(user, { companyId: c.companyId });
            const dollars = (amount: string, count: number) => ({ count, byCurrency: [{ currency: 'USD', amount, count }] });
            assert.deepEqual(d.availableUnsettledCod, dollars('30.00', 1), 'free Available COD only');
            assert.deepEqual(d.codOnOpenSettlements, dollars('30.00', 2), 'COD on Draft and Issued lines');
            assert.deepEqual(d.pendingCod, dollars('7.00', 1));
            // Invalid COD is in no bucket: 30 + 30 + 7 is all the valid COD.
            assert.deepEqual(d.emdadOwesClients, dollars('15.00', 1), 'net 20 − 5 fees');
            assert.deepEqual(d.clientsOweEmdad, dollars('15.00', 1));
            assert.equal(d.drafts, 1);
            assert.equal(d.issued, 2);
            assert.equal(d.carriedForward, null);
            assert.equal(d.open.length, 3);
          } finally {
            await c.archive();
          }
        }),
    },
    {
      name: 'FIN-0141 Q-36 issuing and settling each write one notification to the client company',
      run: () =>
        switchOn(async () => {
          const c = await newCompany();
          try {
            const user = await admin();
            const o = await availableCodOrder(c.companyId);
            const s = await settlements.createDraft(user, { companyId: c.companyId });
            await settlements.addItems(user, s.id, [o.ref]);
            const where = { companyId: c.companyId, referenceType: 'settlement', referenceId: s.id };
            assert.equal(await prisma.notification.count({ where }), 0, 'a Draft notifies nobody');
            await settlements.issue(user, s.id);
            const issued = await prisma.notification.findMany({ where });
            assert.equal(issued.length, 1);
            assert.equal(issued[0].type, 'settlement_issued');
            assert.match(issued[0].body ?? '', /Emdad owes you \$5\.00/);
            await settlements.settle(user, s.id, { paymentReference: `TRX-${randomUUID().slice(0, 6)}` });
            const all = await prisma.notification.findMany({ where, orderBy: { createdAt: 'asc' } });
            assert.deepEqual(all.map((n) => n.type), ['settlement_issued', 'settlement_settled']);
          } finally {
            await c.archive();
          }
        }),
    },
    {
      name: 'FIN-0141 FIN-0142 FIN-0218 the client statement and export equal the admin net in the client sign',
      run: () =>
        switchOn(async () => {
          const c = await newCompany();
          try {
            const user = await admin();
            const o = await availableCodOrder(c.companyId, '40.00');
            const s = await settlements.createDraft(user, { companyId: c.companyId });
            await settlements.addItems(user, s.id, [o.ref]);
            await settlements.addCustomLine(user, s.id, { description: 'Storage', amount: '-12.50', reason: 'pallets' });
            const principal = clientOf(c.companyId);
            assert.equal((await client.list(principal)).items.length, 0, 'the client never sees a Draft');
            await settlements.issue(user, s.id);

            const adminView = await settlements.get(user, s.id);
            const clientView = await client.get(principal, s.id);
            assert.equal(adminView.statement!.reconciles, true);
            assert.equal(clientView.statement!.reconciles, true);
            assert.equal(clientView.statement!.summary.net, '22.50');
            assert.equal(adminView.statement!.summary.net, '-22.50');
            assert.equal(clientView.net, clientView.statement!.summary.net, 'header and statement agree');
            assert.doesNotMatch(JSON.stringify(clientView), /carrierCost|margin|flags/);

            const adminCsv = await settlements.exportOne(user, s.id, 'csv');
            assert.match(String(adminCsv.body), /Carrier cost/);
            let sent: unknown;
            const res = { setHeader: () => undefined, send: (b: unknown) => (sent = b) } as never;
            await client.export(principal, s.id, 'csv', res);
            const csv = String(sent);
            assert.doesNotMatch(csv, /Carrier cost|Margin/);
            const nets = csv
              .trim()
              .split(/\r?\n/)
              .slice(1)
              .map((r) => r.split(',')[8]);
            const sum = nets.reduce((t, v) => t.plus(v), D(0));
            assert.equal(sum.toFixed(2), '22.50', 'export lines add up to the client net');
          } finally {
            await c.archive();
          }
        }),
    },
    {
      name: 'FIN-0128 FIN-0123 a settled COD links to its settlement, Invalid COD is out of the total, list totals match',
      run: () =>
        switchOn(async () => {
          const c = await newCompany();
          try {
            const user = await admin();
            const o = await availableCodOrder(c.companyId, '10.00');
            await codIn(c.companyId, 'invalidated', '100.00');
            await availableCodOrder(c.companyId, '5.00');
            const s = await settlements.createDraft(user, { companyId: c.companyId });
            await settlements.addItems(user, s.id, [o.ref]);
            await settlements.issue(user, s.id);
            const done = await settlements.settle(user, s.id, { paymentReference: `TRX-${randomUUID().slice(0, 6)}` });

            const page = await cod.list(user, { companyId: c.companyId, limit: 50, offset: 0 } as never);
            const settled = page.items.find((i) => i.id === o.codRecordId);
            assert.equal(settled?.status, 'settled');
            assert.deepEqual(settled?.settlement, { id: s.id, number: done.number });

            const counts = await cod.statusCounts(user, { companyId: c.companyId } as never);
            // D-140 (owner 2026-12-16): Invalid COD is kept in the database but not shown on the COD page.
            assert.equal(counts.invalidated, 0, 'D-140: Invalid COD is not on the COD page');
            assert.equal(counts.amounts.invalidated, undefined, 'D-140: no Invalid amount either');
            assert.equal(counts.amounts.allValid, '15.00', 'Invalid COD is not in the total');

            const list = await settlements.list(user, { companyId: c.companyId });
            assert.equal(list.totals.count, 1);
            assert.equal(list.totals.net, '-5.00', 'admin sign: Emdad owes the client 5');
          } finally {
            await c.archive();
          }
        }),
    },
  ];
}

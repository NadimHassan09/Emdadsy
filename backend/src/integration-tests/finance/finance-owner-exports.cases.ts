/**
 * Owner list of 2026-12-07 (exports follow the page): ticked COD rows export only those rows (still
 * inside the filters), and the OMS list / export follow nested group-by levels over the whole filtered
 * list. Throwaway rows in the finance test company, removed afterwards.
 */
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';

import { PrismaClient } from '@prisma/client';

import { AuditLogService } from '../../common/audit/audit-log.service';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { CodRecordsService } from '../../modules/cod/cod-records.service';
import { OmsOrderEventsService } from '../../modules/oms/oms-order-events.service';
import { OmsOrdersService } from '../../modules/oms/oms-orders.service';
import { OmsOutboundSyncService } from '../../modules/oms/oms-outbound-sync.service';
import { OrderAllocationService } from '../../modules/oms/order-allocation.service';

import { FINANCE_TEST_COMPANY_ID, createDeliveredCodOrder, seedAdminId } from './finance-fixtures';

type Case = { name: string; run: () => Promise<void> };

export function ownerExportCases(prisma: PrismaClient): Case[] {
  const realtime = {
    emitOmsOrderEvent: () => undefined,
    emitAuditLogCreated: () => undefined,
    emitInventoryChanged: () => undefined,
    emitCodUpdated: () => undefined,
  } as never;
  const companyAccess = new CompanyAccessService(prisma as never);
  const events = new OmsOrderEventsService(prisma as never);
  const allocation = new OrderAllocationService({ get: () => 'false' } as never, events);
  const sync = new OmsOutboundSyncService(prisma as never, events, allocation, realtime, {} as never);
  const cod = new CodRecordsService(prisma as never, companyAccess, realtime, {} as never, { get: () => undefined } as never);
  const n = null as never;
  const orders = new OmsOrdersService(
    prisma as never, n, companyAccess, allocation, events, sync, realtime, cod, n, n, n,
    { cancelUnconfirmedDraftReturns: async () => ({ cancelledIds: [] }) } as never, n, n, n,
    new AuditLogService(prisma as never, realtime),
  );

  async function staff() {
    return {
      id: await seedAdminId(prisma),
      role: 'super_admin',
      companyId: null,
      tenantScope: 'all' as const,
      authorizedCompanyIds: [],
      email: 'finance-suite@emdad.example',
    } as never;
  }

  const csvRows = (body: string) => body.replace(/^\uFEFF/, '').trim().split(/\r?\n/).slice(1);

  return [
    {
      name: 'OWNER-2026-12-07 a COD export with ticked rows holds only those rows, still inside the filters',
      run: async () => {
        const made = [await createDeliveredCodOrder(prisma), await createDeliveredCodOrder(prisma), await createDeliveredCodOrder(prisma)];
        try {
          const user = await staff();
          const numbers = await Promise.all(
            made.map(async (m) => (await prisma.omsOrder.findUniqueOrThrow({ where: { id: m.orderId }, select: { orderNumber: true } })).orderNumber),
          );
          const base = { companyId: FINANCE_TEST_COMPANY_ID } as never;
          const ticked = await cod.exportCsv(user, { ...(base as object), ids: [made[0].codRecordId, made[2].codRecordId] } as never);
          const rows = csvRows(ticked.body);
          assert.equal(rows.length, 2, 'only the two ticked records');
          assert.ok(rows.some((r) => r.includes(numbers[0])) && rows.some((r) => r.includes(numbers[2])));
          assert.ok(!rows.some((r) => r.includes(numbers[1])), 'the unticked record is not in the file');

          // Ticked rows outside the filter are not exported (the filter still applies).
          const outside = await cod.exportCsv(user, { ...(base as object), status: 'paid_out', ids: [made[0].codRecordId] } as never);
          assert.equal(csvRows(outside.body).length, 0);

          // Nothing ticked: the whole filtered list (at least the three).
          const all = await cod.exportCsv(user, base);
          assert.ok(csvRows(all.body).length >= 3);
        } finally {
          for (const m of made) await m.cleanup();
        }
      },
    },
    {
      name: 'OWNER-2026-12-07 nested group-by sorts the whole filtered OMS list by the levels; the export carries one label per level',
      run: async () => {
        const createdBy = await seedAdminId(prisma);
        const tag = `grp-${randomUUID().slice(0, 8)}`;
        // Created newest-last, cities interleaved, so the date order is not the group order.
        const plan = [
          { city: 'Homs', status: 'delivered' },
          { city: 'Aleppo', status: 'cancelled' },
          { city: 'Homs', status: 'cancelled' },
          { city: 'Aleppo', status: 'delivered' },
          { city: null, status: 'delivered' },
        ] as const;
        const ids: string[] = [];
        try {
          // Each order gets its own creation time, one second apart: created in a tight loop, two
          // could share a millisecond and the "newest first" check below became random (release PR #128).
          const base = Date.now() - plan.length * 1000;
          for (const [i, p] of plan.entries()) {
            const o = await prisma.omsOrder.create({
              data: {
                companyId: FINANCE_TEST_COMPANY_ID,
                createdAt: new Date(base + i * 1000),
                status: p.status,
                requiredShipDate: new Date(),
                recipientName: tag,
                city: p.city,
                currency: 'USD',
                createdBy,
              },
              select: { id: true },
            });
            ids.push(o.id);
          }
          const user = await staff();
          const query = { companyId: FINANCE_TEST_COMPANY_ID, customer: tag, groupBy: ['city', 'status'] };
          const page1 = await orders.list(user, { ...query, limit: 3, offset: 0 } as never);
          const page2 = await orders.list(user, { ...query, limit: 3, offset: 3 } as never);
          assert.equal(page1.groupedAcrossPages, true);
          const seen = [...page1.items, ...page2.items].map((o) => `${o.city ?? '—'}|${o.status}`);
          assert.deepEqual(seen, ['Aleppo|cancelled', 'Aleppo|delivered', 'Homs|cancelled', 'Homs|delivered', '—|delivered'],
            'city then status across both pages; no city last');

          const exp = await orders.listForExport(user, query as never, { maxRows: 100 });
          assert.deepEqual(
            exp.items.map((o) => (o as { groupLabels?: string[] }).groupLabels),
            [['Aleppo', 'cancelled'], ['Aleppo', 'delivered'], ['Homs', 'cancelled'], ['Homs', 'delivered'], ['—', 'delivered']],
          );
          const ticked = await orders.listForExport(user, query as never, { maxRows: 100, ids: [ids[0], ids[1]] });
          assert.deepEqual(ticked.items.map((o) => (o as { groupLabels?: string[] }).groupLabels), [['Aleppo', 'cancelled'], ['Homs', 'delivered']],
            'ticked orders are grouped the same way');

          // No levels: the usual newest-first order and no labels.
          const plain = await orders.listForExport(user, { companyId: FINANCE_TEST_COMPANY_ID, customer: tag } as never, { maxRows: 100 });
          assert.deepEqual(plain.items.map((o) => o.id), [...ids].reverse());
          assert.deepEqual((plain.items[0] as { groupLabels?: string[] }).groupLabels, []);
        } finally {
          await prisma.omsOrder.deleteMany({ where: { id: { in: ids } } });
        }
      },
    },
  ];
}


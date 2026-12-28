/**
 * D-143 (owner 2026-12-17): on a Draft or Issued settlement an admin edits every money amount of a
 * line, by line type, with a reason (`PATCH /finance/settlements/:id/lines/:lineId/amounts`).
 *   A OMS order line: fulfillment, COD fee, carrier cost (overrides kept by a refresh), shipping fee
 *     (the order follows, FIN-0214), and the totals.
 *   B COD: an audited COD correction of the difference, the order's COD follows; allowed on an Issued
 *     settlement (Q-04 does not apply to an edit made on the settlement itself) and down to 0 (D-142).
 *     Settling after the edit needs no review.
 *   C inbound, outbound and subscription lines: their own fields only; a refresh never reverts them nor
 *     flags them for review.
 *   D custom and correction lines: the adjustment, never 0.
 *   E refused: no reason, a field the line type does not have, nothing changed, Settled, cancelled.
 *   F the client never sees the carrier cost, the overrides or a carrier-cost-only change.
 * Settlements can never be deleted (D-010), so each case archives its throwaway company.
 */
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';

import { BadRequestException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

import { InvalidStateException } from '../../common/errors/domain-exceptions';
import { EligibilitySource, EligibleItem, EligibleItemRef, refKey } from '../../modules/settlements/eligibility-source';
import { SettlementsService } from '../../modules/settlements/settlements.service';

import { settlementFixtures } from './finance-m10a.cases';

type Case = { name: string; run: () => Promise<void> };

/**
 * Test eligibility: OMS orders with an Available COD (COD read from the record, so a COD edit is seen
 * by the next refresh) plus inbound, outbound and subscription items the case registers.
 */
class D143Source implements EligibilitySource {
  extra = new Map<string, EligibleItem>();

  constructor(private readonly prisma: PrismaClient) {}

  async list(companyId: string): Promise<EligibleItem[]> {
    const orders = await this.prisma.omsOrder.findMany({ where: { companyId }, select: { id: true } });
    const oms = await Promise.all(orders.map((o) => this.resolve(companyId, { sourceType: 'oms_order', sourceId: o.id })));
    return [...oms.filter((i): i is EligibleItem => !!i), ...[...this.extra.values()].filter((i) => i.companyId === companyId)];
  }

  async resolve(companyId: string, ref: EligibleItemRef): Promise<EligibleItem | null> {
    const extra = this.extra.get(refKey(ref));
    if (extra) return extra.companyId === companyId ? extra : null;
    if (ref.sourceType !== 'oms_order') return null;
    const order = await this.prisma.omsOrder.findFirst({
      where: { id: ref.sourceId, companyId },
      include: { codRecord: { include: { adjustments: { select: { amount: true } } } } },
    });
    const cod = order?.codRecord;
    if (!order || !cod || cod.status !== 'available') return null;
    const current = cod.adjustments.reduce((s, a) => s.plus(a.amount), cod.originalAmount);
    return {
      ...ref,
      lineType: 'oms_order',
      companyId,
      currency: 'USD',
      description: `Order ${order.orderNumber}`,
      occurredAt: cod.availableAt ?? new Date(),
      codRecordId: cod.id,
      codAmount: current.toFixed(2),
      fulfillmentFee: '1',
      shippingFee: order.shippingFee?.toFixed(2) ?? '3',
      // The real source: COD fee = current COD x the fixed COD % (10 % here).
      codFee: current.mul(10).div(100).toDecimalPlaces(2).toFixed(2),
      carrierCost: '2',
      ruleSnapshot: { feeSnapshot: { codFeePercent: '10' } },
    };
  }

  add(companyId: string, lineType: 'inbound_order' | 'outbound_order' | 'subscription_cycle', amounts: Partial<EligibleItem>): EligibleItemRef {
    const sourceType = lineType === 'subscription_cycle' ? 'billing_cycle' : lineType;
    const ref = { sourceType, sourceId: randomUUID() } as EligibleItemRef;
    this.extra.set(refKey(ref), {
      ...ref,
      lineType,
      companyId,
      currency: 'USD',
      description: `${lineType} ${ref.sourceId.slice(0, 6)}`,
      occurredAt: new Date(),
      ruleSnapshot: { test: 'd143' },
      ...amounts,
    });
    return ref;
  }
}

export function d143Cases(prisma: PrismaClient): Case[] {
  const fx = settlementFixtures(prisma);
  const { admin, switchOn, newCompany, availableCodOrder, auditCount, client, clientOf } = fx;
  const source = new D143Source(prisma);
  const settlements = new SettlementsService(prisma as never, fx.access, source);

  type Detail = Awaited<ReturnType<SettlementsService['get']>>;
  const lineOf = (d: Detail, sourceId: string) => {
    const l = d.lines.find((x) => x.sourceId === sourceId && !x.removedAt);
    assert.ok(l, `line for ${sourceId}`);
    return l;
  };

  return [
    {
      name: 'D-143 A an OMS line: fulfillment, COD fee, carrier cost and shipping fee are edited with a reason; totals follow; a refresh keeps them',
      run: () =>
        switchOn(async () => {
          const c = await newCompany();
          try {
            const user = await admin();
            const o = await availableCodOrder(c.companyId);
            const s = await settlements.createDraft(user, { companyId: c.companyId });
            let d = await settlements.addItems(user, s.id, [o.ref]);
            const lineId = lineOf(d, o.orderId).id;
            assert.equal(d.net, '5.00', 'COD 10 - (1 + 3 + 1)');

            d = await settlements.editAmounts(user, s.id, lineId, { fulfillmentFee: '2.00', codFee: '0.50', carrierCost: '2.75', reason: 'agreed with client' });
            let l = lineOf(d, o.orderId);
            assert.equal(l.fulfillmentFee, '2.00');
            assert.equal(l.codFee, '0.50');
            assert.equal(l.carrierCost, '2.75');
            assert.equal(l.margin, '0.25');
            assert.equal(l.net, '4.50');
            assert.equal(d.net, '4.50');
            assert.equal(d.chargesTotal, '5.50');
            assert.equal(d.statement!.summary.net, '-4.50', 'the admin statement shows the admin sign');
            const ev = d.events.filter((e) => e.action === 'amounts_edited');
            assert.equal(ev.length, 1);
            assert.equal(ev[0].reason, 'agreed with client');
            assert.equal(await auditCount('finance.settlement.line_amounts_edited', lineId), 1);

            d = await settlements.editAmounts(user, s.id, lineId, { shippingFee: '5', reason: 'remote area' });
            l = lineOf(d, o.orderId);
            assert.equal(l.shippingFee, '5.00');
            assert.equal(l.shippingFeeEdited, true);
            assert.equal(d.net, '2.50');
            const order = await prisma.omsOrder.findUniqueOrThrow({ where: { id: o.orderId }, select: { shippingFee: true, clientShippingRateBreakdown: true } });
            assert.equal(order.shippingFee?.toFixed(2), '5.00');
            assert.equal((order.clientShippingRateBreakdown as { manualOverride: boolean }).manualOverride, true);
            assert.equal(await auditCount('finance.shipping_fee.adjusted', o.orderId), 1);

            d = await settlements.refresh(user, s.id);
            l = lineOf(d, o.orderId);
            assert.deepEqual(
              [l.fulfillmentFee, l.codFee, l.shippingFee, l.carrierCost, l.net, l.sourceChangedAt],
              ['2.00', '0.50', '5.00', '2.75', '2.50', null],
              'a Draft refresh keeps every edited amount',
            );
            assert.equal(d.net, '2.50');

            await settlements.issue(user, s.id);
            d = await settlements.editAmounts(user, s.id, lineId, { fulfillmentFee: '1.50', reason: 'after issue' });
            assert.equal(d.status, 'issued');
            assert.equal(d.net, '3.00');
            d = await settlements.refresh(user, s.id);
            assert.equal(lineOf(d, o.orderId).sourceChangedAt, null, 'an Issued refresh does not flag edited amounts');
            const done = await settlements.settle(user, s.id, { paymentReference: `TRX-${randomUUID().slice(0, 6)}` });
            assert.equal(done.status, 'settled');
            assert.equal(done.net, '3.00');
          } finally {
            await c.archive();
          }
        }),
    },
    {
      name: 'D-143 B a COD edit records an audited COD correction, the order follows; on an Issued settlement too, down to 0; settling needs no review',
      run: () =>
        switchOn(async () => {
          const c = await newCompany();
          try {
            const user = await admin();
            const o = await availableCodOrder(c.companyId, '20.00');
            const s = await settlements.createDraft(user, { companyId: c.companyId });
            let d = await settlements.addItems(user, s.id, [o.ref]);
            const lineId = lineOf(d, o.orderId).id;
            assert.equal(lineOf(d, o.orderId).codFee, '2.00');

            d = await settlements.editAmounts(user, s.id, lineId, { codAmount: '15.00', reason: 'buyer paid less' });
            let l = lineOf(d, o.orderId);
            assert.equal(l.codAmount, '15.00');
            assert.equal(l.codFee, '1.50', 'COD fee follows the fixed COD %');
            assert.equal(d.codTotal, '15.00');
            const adj = await prisma.codAdjustment.findMany({ where: { codRecordId: o.codRecordId } });
            assert.equal(adj.length, 1);
            assert.equal(adj[0].amount.toFixed(2), '-5.00');
            assert.equal(adj[0].reason, 'buyer paid less');
            let order = await prisma.omsOrder.findUniqueOrThrow({ where: { id: o.orderId }, select: { codAmount: true, codAmountManual: true } });
            assert.equal(order.codAmount?.toFixed(2), '15.00');
            assert.equal(order.codAmountManual, true);
            assert.equal(await auditCount('finance.cod.adjusted', o.codRecordId), 1);
            const events = await prisma.omsOrderEvent.findMany({ where: { omsOrderId: o.orderId, eventType: 'cod.adjustment_created' } });
            assert.equal(events.length, 1);

            d = await settlements.refresh(user, s.id);
            assert.equal(lineOf(d, o.orderId).codAmount, '15.00', 'the source now has the same COD');

            await settlements.issue(user, s.id);
            d = await settlements.editAmounts(user, s.id, lineId, { codAmount: '0', reason: 'product broken' });
            l = lineOf(d, o.orderId);
            assert.equal(l.codAmount, '0.00');
            assert.equal(l.codFee, '0.00');
            order = await prisma.omsOrder.findUniqueOrThrow({ where: { id: o.orderId }, select: { codAmount: true, codAmountManual: true } });
            assert.equal(order.codAmount?.toFixed(2), '0.00');
            const rec = await prisma.codRecord.findUniqueOrThrow({ where: { id: o.codRecordId }, include: { adjustments: true } });
            assert.equal(rec.adjustments.reduce((t, a) => t.plus(a.amount), rec.originalAmount).toFixed(2), '0.00');

            const done = await settlements.settle(user, s.id, { paymentReference: `TRX-${randomUUID().slice(0, 6)}` });
            assert.equal(done.status, 'settled', 'no line needs review after a COD edit');
            await assert.rejects(settlements.editAmounts(user, s.id, lineId, { codAmount: '5', reason: 'too late' }), InvalidStateException);
          } finally {
            // Test data only: M1-07 D7 expects no order in the database marked manual (D-142 removes its rows too).
            await prisma.omsOrder.updateMany({ where: { companyId: c.companyId }, data: { codAmountManual: false } });
            await c.archive();
          }
        }),
    },
    {
      name: 'D-143 C inbound, outbound and subscription lines edit their own amounts; a refresh neither reverts nor flags them',
      run: () =>
        switchOn(async () => {
          const c = await newCompany();
          try {
            const user = await admin();
            const inbound = source.add(c.companyId, 'inbound_order', { fulfillmentFee: '4.00' });
            const outbound = source.add(c.companyId, 'outbound_order', { fulfillmentFee: '2.00', shippingFee: '3.00', carrierCost: '1.00' });
            const sub = source.add(c.companyId, 'subscription_cycle', { subscriptionFee: '10.00' });
            const s = await settlements.createDraft(user, { companyId: c.companyId });
            let d = await settlements.addItems(user, s.id, [inbound, outbound, sub]);
            assert.equal(d.net, '-19.00');

            await assert.rejects(
              settlements.editAmounts(user, s.id, lineOf(d, inbound.sourceId).id, { shippingFee: '1', reason: 'not allowed' }),
              BadRequestException,
            );
            await assert.rejects(
              settlements.editAmounts(user, s.id, lineOf(d, sub.sourceId).id, { fulfillmentFee: '1', reason: 'not allowed' }),
              /cannot be edited on this line/,
            );
            d = await settlements.editAmounts(user, s.id, lineOf(d, inbound.sourceId).id, { fulfillmentFee: '3.00', reason: 'pallet discount' });
            d = await settlements.editAmounts(user, s.id, lineOf(d, outbound.sourceId).id, {
              fulfillmentFee: '1.00',
              shippingFee: '2.50',
              carrierCost: '3.00',
              reason: 'carrier invoice',
            });
            d = await settlements.editAmounts(user, s.id, lineOf(d, sub.sourceId).id, { subscriptionFee: '8.00', reason: 'promo month' });
            assert.equal(lineOf(d, outbound.sourceId).margin, '-0.50');
            assert.equal(d.net, '-14.50', '-(3) - (1 + 2.5) - 8');

            for (const status of ['draft', 'issued'] as const) {
              if (status === 'issued') await settlements.issue(user, s.id);
              d = await settlements.refresh(user, s.id);
              assert.equal(d.net, '-14.50', `${status}: a refresh keeps the edited amounts`);
              assert.deepEqual(
                d.lines.filter((l) => !l.removedAt).map((l) => l.sourceChangedAt),
                [null, null, null],
                `${status}: no line is flagged for review`,
              );
              assert.equal(lineOf(d, outbound.sourceId).carrierCost, '3.00');
            }
          } finally {
            source.extra.clear();
            await c.archive();
          }
        }),
    },
    {
      name: 'D-143 D a custom or correction line edits its adjustment (never 0); E no reason, nothing changed and cancelled are refused',
      run: () =>
        switchOn(async () => {
          const c = await newCompany();
          try {
            const user = await admin();
            const s = await settlements.createDraft(user, { companyId: c.companyId });
            let d = await settlements.addCustomLine(user, s.id, { description: 'Goodwill', amount: '5', reason: 'late pickup' });
            const lineId = d.lines[0].id as string;
            await assert.rejects(settlements.editAmounts(user, s.id, lineId, { adjustment: '-2', reason: '' }), /reason/);
            await assert.rejects(settlements.editAmounts(user, s.id, lineId, { adjustment: '0', reason: 'typo fix' }), /cannot be 0/);
            await assert.rejects(settlements.editAmounts(user, s.id, lineId, { adjustment: '5', reason: 'typo fix' }), /Nothing changed/);
            d = await settlements.editAmounts(user, s.id, lineId, { adjustment: '-2.25', reason: 'typo fix' });
            assert.equal(d.lines[0].adjustment, '-2.25');
            assert.equal(d.adjustmentsTotal, '-2.25');
            assert.equal(d.net, '-2.25');
            await settlements.cancel(user, s.id, 'not needed');
            await assert.rejects(settlements.editAmounts(user, s.id, lineId, { adjustment: '1', reason: 'too late' }), InvalidStateException);
          } finally {
            await c.archive();
          }
        }),
    },
    {
      name: 'D-143 F the client never sees the carrier cost, the overrides or a carrier-cost-only change',
      run: () =>
        switchOn(async () => {
          const c = await newCompany();
          try {
            const user = await admin();
            const o = await availableCodOrder(c.companyId);
            const s = await settlements.createDraft(user, { companyId: c.companyId });
            let d = await settlements.addItems(user, s.id, [o.ref]);
            const lineId = lineOf(d, o.orderId).id;
            await settlements.issue(user, s.id);
            await settlements.editAmounts(user, s.id, lineId, { carrierCost: '7.77', reason: 'secret carrier invoice' });
            d = await settlements.editAmounts(user, s.id, lineId, { fulfillmentFee: '2.00', carrierCost: '6.66', reason: 'agreed with client' });
            assert.equal(lineOf(d, o.orderId).carrierCost, '6.66', 'the admin sees it');
            const seen = await client.get(clientOf(c.companyId), s.id);
            const text = JSON.stringify(seen);
            for (const hidden of ['carrierCost', 'amountOverrides', '6.66', '7.77', 'margin', 'secret carrier invoice', 'carrier_cost_edited']) {
              assert.ok(!text.includes(hidden), `the client response must not contain ${hidden}`);
            }
            assert.ok(seen.events.some((e) => e.action === 'amounts_edited' && e.reason === 'agreed with client'));
            assert.equal(seen.net, '4.00', 'COD 10 - (2 + 3 + 1); the carrier cost is not in net');
          } finally {
            await c.archive();
          }
        }),
    },
  ];
}

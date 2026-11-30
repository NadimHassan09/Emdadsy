import { Prisma } from '@prisma/client';

import { ratesEffectiveAt } from '../billing/billing-plan-rates';
import {
  Basis,
  cents,
  classifyInboundOrder,
  classifyOmsOrder,
  classifyStandaloneOutbound,
  computeOmsLineAmounts,
  correctionFor,
  isPreCutover,
  netOf,
  subscriptionLineFor,
  summarize,
} from './settlement-rules';

type Tx = Prisma.TransactionClient;

/** A line ready to be written to settlement_lines. */
export type BuiltLine = {
  kind: 'oms' | 'inbound' | 'outbound' | 'subscription' | 'correction' | 'carry_forward';
  omsOrderId?: string | null;
  inboundOrderId?: string | null;
  outboundOrderId?: string | null;
  invoiceId?: string | null;
  referenceSettlementId?: string | null;
  orderNumber?: string | null;
  title?: string | null;
  basis?: Basis | null;
  preCutover?: boolean;
  cod?: string | null;
  codFee?: string | null;
  codFeePercent?: string | null;
  fulfillmentFee?: string | null;
  shippingFee?: string | null;
  amount?: string | null;
  net: string;
  flags: string[];
  notes: string[];
  reason?: string | null;
  sourceFingerprint?: string | null;
};

export type AttentionItem = { orderId: string; orderNumber: string | null; reason: string };

const SETTLEABLE_OMS_STATUSES = ['delivered', 'returned', 'cancelled'] as const;
const OUTBOUND_DISPATCHED = ['shipped', 'out_for_delivery', 'delivered', 'externally_fulfilled', 'returned'] as const;
const OPEN_INVOICE_STATUSES = ['draft', 'unpaid', 'open', 'overdue'] as const;

const OMS_SELECT = {
  id: true,
  orderNumber: true,
  status: true,
  paymentMethod: true,
  cancelledFromStatus: true,
  createdAt: true,
  shippingFee: true,
  outboundOrder: { select: { shippedAt: true } },
  codRecord: {
    select: {
      status: true,
      originalAmount: true,
      currency: true,
      accountAmount: true,
      adjustments: { select: { amount: true } },
    },
  },
} satisfies Prisma.OmsOrderSelect;

type OmsRow = Prisma.OmsOrderGetPayload<{ select: typeof OMS_SELECT }>;

/** Current COD in USD: original + adjustments. Pounds use the USD amount fixed when the record was made. */
export function codAmountUsd(rec: OmsRow['codRecord']): Prisma.Decimal | null {
  if (!rec) return null;
  const current = rec.adjustments.reduce((sum, a) => sum.plus(a.amount), new Prisma.Decimal(rec.originalAmount));
  if ((rec.currency ?? 'USD').toUpperCase() === 'USD') return current;
  if (rec.accountAmount == null || new Prisma.Decimal(rec.originalAmount).isZero()) return null;
  return current.times(rec.accountAmount).div(rec.originalAmount);
}

function omsFingerprint(o: OmsRow): string {
  const cod = codAmountUsd(o.codRecord);
  return [
    o.status,
    o.paymentMethod ?? '-',
    o.codRecord?.status ?? '-',
    cod == null ? '-' : cents(cod).toFixed(2),
    o.shippingFee == null ? '-' : cents(o.shippingFee).toFixed(2),
  ].join('|');
}

type RateRow = {
  effectiveFrom: Date;
  omsOrderFee: Prisma.Decimal;
  codFeePercent: Prisma.Decimal;
  inboundOrderFee: Prisma.Decimal;
  outboundOrderFee: Prisma.Decimal;
};

async function rateLookup(tx: Tx, companyId: string) {
  const revisions = await tx.billingPlanRateRevision.findMany({ where: { companyId } });
  const plan = await tx.billingPlan.findFirst({
    where: { companyId },
    orderBy: [{ active: 'desc' }, { createdAt: 'desc' }],
  });
  return (at: Date): RateRow => {
    const found = ratesEffectiveAt(revisions, at);
    if (found) return found;
    if (!plan) throw new Error('This client has no billing plan.');
    return { ...plan, effectiveFrom: plan.createdAt };
  };
}

type Overrides = Partial<Record<'codFee' | 'fulfillmentFee' | 'shippingFee', string>>;

/** Applies manual line edits (from a finance user) to freshly computed amounts. */
export function applyOverrides<T extends { cod?: string | null; codFee?: string | null; fulfillmentFee?: string | null; shippingFee?: string | null; net: string; flags: string[] }>(
  amounts: T,
  overrides: Overrides,
): T {
  const out = { ...amounts, flags: [...amounts.flags] };
  for (const field of ['codFee', 'fulfillmentFee', 'shippingFee'] as const) {
    if (overrides[field] != null) out[field] = cents(overrides[field]!).toFixed(2);
  }
  if (out.shippingFee != null) out.flags = out.flags.filter((f) => f !== 'missing_shipping_fee');
  out.net = netOf(out);
  return out;
}

function omsFacts(o: OmsRow, held: { active?: string | null; settled?: string | null }, codStatusOverride?: string | null) {
  return {
    status: o.status,
    paymentMethod: o.paymentMethod,
    codStatus: codStatusOverride !== undefined ? codStatusOverride : (o.codRecord?.status ?? null),
    hasCodRecord: o.codRecord != null,
    cancelledFromStatus: o.cancelledFromStatus,
    dispatchedAt: o.outboundOrder?.shippedAt ?? null,
    createdAt: o.createdAt,
    activeSettlementId: held.active ?? null,
    settledInSettlementId: held.settled ?? null,
  };
}

function correctionReason(prevBasis: string | null, nowBasis: string, diff: { cod: string; codFee: string; fulfillmentFee: string; shippingFee: string }, feeReason: string | null): string {
  const reasons: string[] = [];
  if (prevBasis === 'cod' && nowBasis === 'returned') reasons.push('Order returned after settlement');
  else if (diff.cod !== '0.00') reasons.push('COD amount corrected after settlement');
  if (diff.shippingFee !== '0.00') reasons.push(`Shipping fee changed after settlement${feeReason ? `: ${feeReason}` : ''}`);
  if (diff.fulfillmentFee !== '0.00') reasons.push('Order fee changed after settlement');
  if (reasons.length === 0) reasons.push('Amounts changed after settlement');
  return reasons.join('; ');
}

/**
 * Everything a new settlement for this client would contain right now, and the orders that need
 * a person. Read-only. `ignoreSettlementId` treats that settlement's own lines as not holding
 * anything (used to refresh a line of a draft).
 */
export async function buildSettlementLines(
  tx: Tx,
  companyId: string,
  opts: { cutoverAt: Date; now?: Date; ignoreSettlementId?: string },
): Promise<{ lines: BuiltLine[]; attention: AttentionItem[] }> {
  const now = opts.now ?? new Date();
  const rateAt = await rateLookup(tx, companyId);
  const lines: BuiltLine[] = [];
  const attention: AttentionItem[] = [];

  const holding = await tx.settlementLine.findMany({
    where: {
      companyId,
      holds: true,
      ...(opts.ignoreSettlementId ? { settlementId: { not: opts.ignoreSettlementId } } : {}),
    },
    select: {
      kind: true,
      omsOrderId: true,
      inboundOrderId: true,
      outboundOrderId: true,
      invoiceId: true,
      referenceSettlementId: true,
      settlementId: true,
      basis: true,
      preCutover: true,
      cod: true,
      codFee: true,
      codFeePercent: true,
      fulfillmentFee: true,
      shippingFee: true,
      overrides: true,
      settlement: { select: { status: true } },
    },
  });
  const heldOms = new Map<string, (typeof holding)[number]>();
  const heldInbound = new Set<string>();
  const heldOutbound = new Set<string>();
  const heldInvoices = new Set<string>();
  const carried = new Set<string>();
  const correctionsByOrder = new Map<string, (typeof holding)[number][]>();
  for (const h of holding) {
    if (h.kind === 'oms' && h.omsOrderId) heldOms.set(h.omsOrderId, h);
    if (h.kind === 'inbound' && h.inboundOrderId) heldInbound.add(h.inboundOrderId);
    if (h.kind === 'outbound' && h.outboundOrderId) heldOutbound.add(h.outboundOrderId);
    if (h.kind === 'subscription' && h.invoiceId) heldInvoices.add(h.invoiceId);
    if (h.kind === 'carry_forward' && h.referenceSettlementId) carried.add(h.referenceSettlementId);
    if (h.kind === 'correction' && h.omsOrderId) {
      correctionsByOrder.set(h.omsOrderId, [...(correctionsByOrder.get(h.omsOrderId) ?? []), h]);
    }
  }

  // 1. OMS orders not yet in any settlement.
  const omsOrders = await tx.omsOrder.findMany({
    where: { companyId, status: { in: [...SETTLEABLE_OMS_STATUSES] } },
    select: OMS_SELECT,
    orderBy: { createdAt: 'asc' },
  });
  for (const o of omsOrders) {
    const held = heldOms.get(o.id);
    if (held) continue;
    const c = classifyOmsOrder(omsFacts(o, {}), { cutoverAt: opts.cutoverAt });
    if (c.decision === 'attention') {
      attention.push({ orderId: o.id, orderNumber: o.orderNumber, reason: c.reason });
      continue;
    }
    if (c.decision !== 'include' || !c.basis) continue;
    const cod = c.basis === 'cod' ? codAmountUsd(o.codRecord) : new Prisma.Decimal(0);
    if (cod == null) {
      attention.push({ orderId: o.id, orderNumber: o.orderNumber, reason: 'cod_amount_not_in_usd' });
      continue;
    }
    const rates = rateAt(o.createdAt);
    const amounts = computeOmsLineAmounts({
      basis: c.basis,
      preCutover: c.preCutover,
      cod,
      codFeePercent: rates.codFeePercent,
      omsFee: rates.omsOrderFee,
      shippingFee: o.shippingFee,
    });
    lines.push({
      kind: 'oms',
      omsOrderId: o.id,
      orderNumber: o.orderNumber,
      basis: c.basis,
      preCutover: c.preCutover,
      codFeePercent: cents(rates.codFeePercent).toFixed(2),
      ...amounts,
      sourceFingerprint: omsFingerprint(o),
    });
  }

  // 2. Corrections for orders already settled whose amounts changed since.
  const settledLines = [...heldOms.values()].filter((h) => h.settlement.status === 'settled');
  if (settledLines.length > 0) {
    const settledOrders = await tx.omsOrder.findMany({
      where: { id: { in: settledLines.map((h) => h.omsOrderId!) } },
      select: { ...OMS_SELECT, shippingFeeChanges: { orderBy: { createdAt: 'desc' }, take: 1, select: { reason: true } } },
    });
    const byId = new Map(settledOrders.map((o) => [o.id, o]));
    for (const original of settledLines) {
      const o = byId.get(original.omsOrderId!);
      if (!o) continue;
      // The COD was marked paid out by the settlement itself: for "what is true now" it counts as collected.
      const codStatus = o.codRecord?.status === 'paid_out' ? 'available' : (o.codRecord?.status ?? null);
      const c = classifyOmsOrder(omsFacts(o, {}, codStatus), { cutoverAt: opts.cutoverAt });
      if (c.decision === 'attention') {
        attention.push({ orderId: o.id, orderNumber: o.orderNumber, reason: `after_settlement_${c.reason}` });
        continue;
      }
      if (c.decision !== 'include' || !c.basis) continue;
      const cod = c.basis === 'cod' ? codAmountUsd(o.codRecord) : new Prisma.Decimal(0);
      if (cod == null) continue;
      const rates = rateAt(o.createdAt);
      let nowAmounts = computeOmsLineAmounts({
        basis: c.basis,
        preCutover: original.preCutover,
        cod,
        codFeePercent: original.codFeePercent ?? rates.codFeePercent,
        omsFee: rates.omsOrderFee,
        shippingFee: o.shippingFee ?? original.shippingFee,
      });
      const overrides = { ...((original.overrides as Overrides) ?? {}) };
      if (c.basis !== 'cod') delete overrides.codFee;
      nowAmounts = applyOverrides(nowAmounts, overrides);

      const prior = [original, ...(correctionsByOrder.get(o.id) ?? [])];
      const sum = (f: 'cod' | 'codFee' | 'fulfillmentFee' | 'shippingFee') =>
        prior.reduce((s, l) => s.plus(l[f] ?? 0), new Prisma.Decimal(0)).toFixed(2);
      const prev = { cod: sum('cod'), codFee: sum('codFee'), fulfillmentFee: sum('fulfillmentFee'), shippingFee: sum('shippingFee') };
      const diff = correctionFor({ ...prev, net: netOf(prev) }, nowAmounts);
      if (!diff) continue;
      lines.push({
        kind: 'correction',
        omsOrderId: o.id,
        orderNumber: o.orderNumber,
        referenceSettlementId: original.settlementId,
        basis: c.basis,
        preCutover: original.preCutover,
        codFeePercent: original.codFeePercent?.toFixed(2) ?? null,
        ...diff,
        flags: [],
        notes: [],
        reason: correctionReason(original.basis, c.basis, diff, o.shippingFeeChanges[0]?.reason ?? null),
        sourceFingerprint: omsFingerprint(o),
      });
    }
  }

  // 3. Inbound orders completed after the cutover (earlier ones were billed in legacy invoices).
  const inbound = await tx.inboundOrder.findMany({
    where: { companyId, status: 'completed' },
    select: { id: true, orderNumber: true, status: true, completedAt: true, createdAt: true },
  });
  for (const i of inbound) {
    if (heldInbound.has(i.id)) continue;
    if (isPreCutover({ dispatchedAt: i.completedAt, createdAt: i.createdAt }, opts.cutoverAt)) continue;
    if (classifyInboundOrder({ status: i.status }).decision !== 'include') continue;
    const fee = cents(rateAt(i.createdAt).inboundOrderFee);
    if (fee.lte(0)) continue;
    lines.push({
      kind: 'inbound',
      inboundOrderId: i.id,
      orderNumber: i.orderNumber,
      fulfillmentFee: fee.toFixed(2),
      net: fee.negated().toFixed(2),
      flags: [],
      notes: [],
      sourceFingerprint: i.status,
    });
  }

  // 4. Outbound orders that do not belong to an OMS order.
  const outbound = await tx.outboundOrder.findMany({
    where: { companyId, status: { in: [...OUTBOUND_DISPATCHED] }, omsOrder: { is: null } },
    select: { id: true, orderNumber: true, status: true, shippedAt: true, createdAt: true },
  });
  for (const ob of outbound) {
    if (heldOutbound.has(ob.id)) continue;
    if (isPreCutover({ dispatchedAt: ob.shippedAt, createdAt: ob.createdAt }, opts.cutoverAt)) continue;
    if (classifyStandaloneOutbound({ status: ob.status, linkedOmsOrderId: null }).decision !== 'include') continue;
    const fee = cents(rateAt(ob.createdAt).outboundOrderFee);
    if (fee.lte(0)) continue;
    lines.push({
      kind: 'outbound',
      outboundOrderId: ob.id,
      orderNumber: ob.orderNumber,
      fulfillmentFee: fee.toFixed(2),
      net: fee.negated().toFixed(2),
      flags: [],
      notes: [],
      sourceFingerprint: ob.status,
    });
  }

  // 5. Subscription fees of ended cycles that are still unpaid (charged once per cycle).
  const invoices = await tx.invoice.findMany({
    where: {
      companyId,
      invoiceSource: 'cycle',
      status: { in: [...OPEN_INVOICE_STATUSES] },
      billingCycle: { endsAt: { lte: now } },
    },
    select: {
      id: true,
      invoiceNumber: true,
      status: true,
      grandTotal: true,
      billingCycle: { select: { startsAt: true, endsAt: true } },
    },
    orderBy: { createdAt: 'asc' },
  });
  for (const inv of invoices) {
    if (heldInvoices.has(inv.id)) continue;
    const sub = subscriptionLineFor({ fixedSubscriptionFee: inv.grandTotal });
    if (!sub) continue;
    const period = inv.billingCycle
      ? `${inv.billingCycle.startsAt.toISOString().slice(0, 10)} – ${inv.billingCycle.endsAt.toISOString().slice(0, 10)}`
      : '';
    lines.push({
      kind: 'subscription',
      invoiceId: inv.id,
      orderNumber: inv.invoiceNumber || null,
      title: `Subscription ${period}`.trim(),
      amount: sub.amount,
      net: sub.net,
      flags: [],
      notes: [],
      sourceFingerprint: `${inv.status}|${cents(inv.grandTotal).toFixed(2)}`,
    });
  }

  // 6. Negative nets carried forward from settled settlements (carried once).
  const toCarry = await tx.settlement.findMany({
    where: { companyId, status: 'settled', negativeHandling: 'carry_forward' },
    select: { id: true, number: true, net: true },
    orderBy: { settledAt: 'asc' },
  });
  for (const s of toCarry) {
    if (carried.has(s.id) || s.id === opts.ignoreSettlementId) continue;
    lines.push({
      kind: 'carry_forward',
      referenceSettlementId: s.id,
      title: `Carried forward from ${s.number}`,
      amount: s.net.toFixed(2),
      net: s.net.toFixed(2),
      flags: [],
      notes: [],
    });
  }

  return { lines, attention };
}

/** What each line's source looks like now (same fingerprint as when the line was built). */
export async function currentFingerprints(
  tx: Tx | Prisma.TransactionClient,
  lines: Array<{ id: string; kind: string; omsOrderId: string | null; inboundOrderId: string | null; outboundOrderId: string | null; invoiceId: string | null }>,
): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  const omsIds = lines.filter((l) => l.omsOrderId).map((l) => l.omsOrderId!);
  const inboundIds = lines.filter((l) => l.inboundOrderId).map((l) => l.inboundOrderId!);
  const outboundIds = lines.filter((l) => l.outboundOrderId).map((l) => l.outboundOrderId!);
  const invoiceIds = lines.filter((l) => l.invoiceId).map((l) => l.invoiceId!);
  const [oms, inb, outb, inv] = await Promise.all([
    omsIds.length ? tx.omsOrder.findMany({ where: { id: { in: omsIds } }, select: OMS_SELECT }) : [],
    inboundIds.length ? tx.inboundOrder.findMany({ where: { id: { in: inboundIds } }, select: { id: true, status: true } }) : [],
    outboundIds.length ? tx.outboundOrder.findMany({ where: { id: { in: outboundIds } }, select: { id: true, status: true } }) : [],
    invoiceIds.length
      ? tx.invoice.findMany({ where: { id: { in: invoiceIds } }, select: { id: true, status: true, grandTotal: true } })
      : [],
  ]);
  const omsMap = new Map(oms.map((o) => [o.id, omsFingerprint(o)]));
  const inbMap = new Map(inb.map((o) => [o.id, o.status as string]));
  const outMap = new Map(outb.map((o) => [o.id, o.status as string]));
  const invMap = new Map(inv.map((i) => [i.id, `${i.status}|${cents(i.grandTotal).toFixed(2)}`]));
  for (const l of lines) {
    if (l.omsOrderId) out.set(l.id, omsMap.get(l.omsOrderId) ?? null);
    else if (l.inboundOrderId) out.set(l.id, inbMap.get(l.inboundOrderId) ?? null);
    else if (l.outboundOrderId) out.set(l.id, outMap.get(l.outboundOrderId) ?? null);
    else if (l.invoiceId) out.set(l.id, invMap.get(l.invoiceId) ?? null);
  }
  return out;
}

/** The settlement_lines row for a built line. */
export function lineCreateData(settlementId: string, companyId: string, l: BuiltLine): Prisma.SettlementLineCreateManyInput {
  return {
    settlementId,
    companyId,
    kind: l.kind,
    omsOrderId: l.omsOrderId ?? null,
    inboundOrderId: l.inboundOrderId ?? null,
    outboundOrderId: l.outboundOrderId ?? null,
    invoiceId: l.invoiceId ?? null,
    referenceSettlementId: l.referenceSettlementId ?? null,
    orderNumber: l.orderNumber ?? null,
    title: l.title ?? null,
    basis: l.basis ?? null,
    preCutover: l.preCutover ?? false,
    cod: l.cod ?? null,
    codFee: l.codFee ?? null,
    codFeePercent: l.codFeePercent ?? null,
    fulfillmentFee: l.fulfillmentFee ?? null,
    shippingFee: l.shippingFee ?? null,
    amount: l.amount ?? null,
    net: l.net,
    flags: l.flags,
    notes: l.notes,
    reason: l.reason ?? null,
    sourceFingerprint: l.sourceFingerprint ?? null,
  };
}

const money2 = (v: Prisma.Decimal | null | undefined) => (v == null ? null : v.toFixed(2));

/** Recomputes a settlement's stored totals from its lines. */
export async function refreshSettlementTotals(tx: Tx, settlementId: string) {
  const lines = await tx.settlementLine.findMany({ where: { settlementId } });
  const summary = summarize(
    lines.map((l) => ({
      kind: l.kind,
      cod: money2(l.cod),
      codFee: money2(l.codFee),
      fulfillmentFee: money2(l.fulfillmentFee),
      shippingFee: money2(l.shippingFee),
      amount: money2(l.amount),
      net: l.net.toFixed(2),
    })),
  );
  await tx.settlement.update({
    where: { id: settlementId },
    data: { summary: summary as unknown as Prisma.InputJsonValue, net: summary.net },
  });
}

/** Saves a built draft: settlement, lines, totals and the "created" audit event. Returns its id. */
export async function writeDraft(
  tx: Tx,
  companyId: string,
  built: { lines: BuiltLine[]; attention: AttentionItem[] },
  opts: { idempotencyKey: string | null; createdById: string | null; source: string },
): Promise<string> {
  const s = await tx.settlement.create({
    data: {
      companyId,
      idempotencyKey: opts.idempotencyKey,
      createdById: opts.createdById,
      attention: built.attention as unknown as Prisma.InputJsonValue,
    },
    select: { id: true },
  });
  await tx.settlementLine.createMany({ data: built.lines.map((l) => lineCreateData(s.id, companyId, l)) });
  await refreshSettlementTotals(tx, s.id);
  await tx.settlementEvent.create({
    data: {
      settlementId: s.id,
      companyId,
      action: 'created',
      actorId: opts.createdById,
      payload: { lines: built.lines.length, needsAttention: built.attention.length, source: opts.source },
    },
  });
  return s.id;
}

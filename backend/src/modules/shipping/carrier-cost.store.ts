import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CarrierShipmentStatus, Prisma } from '@prisma/client';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { CarrierCostRow, CostRate, EffectiveCarrierCost, effectiveCarrierCost, isUsd, orderCarrierCost } from '../../common/finance/carrier-cost';
import { FINANCE_AUDIT_ACTIONS, recordFinanceAudit } from '../../common/finance/finance-audit';
import { activeNewSypPerUsd } from '../../common/money/money-settings';
import { flagMissingValue, resolveOpenMissingValue } from '../finance/missing-values/missing-values.service';
import { rateInUse } from '../settlements/settlement-lira';
import { decideCarrierCostUpdate, planInitialCarrierFee } from './carrier-cost.update';
import { carrierPriceCurrency } from './carrier-currency';
import { pickActiveCarrierShipment } from './shipping-lifecycle.util';

/**
 * Milestone 5: every write of a carrier cost goes through here, so the stored USD equivalent
 * (FIN-0213), the "missing carrier cost" marker (FIN-0037) and the audit (FIN-0039) stay in step.
 */
type Db = Prisma.TransactionClient;

/** Marker field on the OMS order (entity `oms_order`). */
export const CARRIER_COST_FIELD = 'carrier_cost';

export const SHIPMENT_COST_SELECT = {
  id: true,
  outboundOrderId: true,
  providerCode: true,
  status: true,
  supersededAt: true,
  trackingNumber: true,
  externalAwb: true,
  shippingCost: true,
  currency: true,
  shippingCostEventAt: true,
  shippingCostSource: true,
  quotedAmount: true,
  quotedCurrency: true,
  manualCostAmount: true,
  manualCostCurrency: true,
  costFxRate: true,
  costFxRateDate: true,
  costUsd: true,
  rawResultMeta: true,
} as const;

type ShipmentCostRow = Prisma.CarrierShipmentGetPayload<{ select: typeof SHIPMENT_COST_SELECT }>;

export type CarrierCostEvent = {
  providerCode: string;
  externalEventId?: string | null;
  timestamp?: Date | null;
  rawPayload: unknown;
  costSource?: string | null;
};

/** Only a lira cost without a rate of its own needs one, so nothing is read for any other. */
const waitsForRate = (rows: CarrierCostRow[]) => rows.some((r) => effectiveCarrierCost(r).missing === 'no_rate');

/** D-183: today's rate, for a cost that is on no settlement. */
export async function todaysCostRate(db: Db, rows: CarrierCostRow[]): Promise<CostRate> {
  return { newSypPerUsd: waitsForRate(rows) ? await activeNewSypPerUsd(db) : null, estimate: true };
}

/**
 * D-183: the rate for the lira cost of one order: the one its settlement was issued at, else (as an estimate) the rate
 * of its draft, else today's.
 */
export async function orderCostRate(db: Db, orderIds: Array<string | null>, rows: CarrierCostRow[]): Promise<CostRate> {
  if (!waitsForRate(rows)) return { newSypPerUsd: null, estimate: false };
  const line = await db.settlementLine.findFirst({
    where: { sourceId: { in: orderIds.filter((id): id is string => !!id) }, lineType: { in: ['oms_order', 'outbound_order'] }, removedAt: null, settlement: { status: { not: 'cancelled' } } },
    select: { settlement: { select: { ownSypPerUsd: true, newSypPerUsd: true, rateFixedAt: true } } },
  });
  const s = line?.settlement;
  if (s?.rateFixedAt) return { newSypPerUsd: s.newSypPerUsd, estimate: false };
  const today = await activeNewSypPerUsd(db);
  return { newSypPerUsd: s ? rateInUse(s, today).newSypPerUsd : today, estimate: true };
}

/** D-183: with a rate in use no lira cost waits for one any more, so Needs attention closes those lines. */
export async function closeCostsWithoutRate(db: Db, userId: string | null): Promise<number> {
  const { count } = await db.financeMissingValue.updateMany({
    where: { entityType: 'oms_order', field: CARRIER_COST_FIELD, reason: 'no_rate', status: 'open' },
    data: { status: 'resolved', resolvedAt: new Date(), resolvedBy: userId },
  });
  return count;
}

/**
 * Recomputes and stores the USD equivalent of a shipment's effective cost, then closes the order's
 * carrier cost marker when a USD value is known, or (re)flags it when an SYP cost has no rate.
 * D-183: dollars at today's rate are an estimate: they close the marker and are never stored.
 */
export async function refreshCarrierCost(
  db: Db,
  shipmentId: string,
  actorUserId: string | null = null,
): Promise<EffectiveCarrierCost> {
  const row = await db.carrierShipment.findUniqueOrThrow({ where: { id: shipmentId }, select: SHIPMENT_COST_SELECT });
  const effective = effectiveCarrierCost(row, await todaysCostRate(db, [row]));
  const usd = effective.usd == null || effective.estimated ? null : new Prisma.Decimal(effective.usd);
  const changed = (row.costUsd == null) !== (usd == null) || (row.costUsd != null && usd != null && !row.costUsd.eq(usd));
  if (changed) {
    await db.carrierShipment.update({ where: { id: shipmentId }, data: { costUsd: usd } });
  }
  const order = await db.omsOrder.findFirst({
    where: { outboundOrderId: row.outboundOrderId },
    select: { id: true, companyId: true, orderNumber: true },
  });
  if (!order) return effective;
  if (effective.usd != null) {
    await resolveOpenMissingValue(db, {
      entityType: 'oms_order',
      entityId: order.id,
      field: CARRIER_COST_FIELD,
      value: effective.usd,
      userId: actorUserId,
    });
  } else if (effective.missing === 'no_rate') {
    await flagMissingValue(db, {
      companyId: order.companyId,
      entityType: 'oms_order',
      entityId: order.id,
      entityLabel: order.orderNumber,
      field: CARRIER_COST_FIELD,
      reason: 'no_rate',
      defaultValue: null,
    });
  }
  return effective;
}

/**
 * FIN-0037: when the order leaves the warehouse with a carrier shipment but no known USD carrier
 * cost, it is listed on Needs attention (closed automatically when the cost arrives or is entered).
 */
export async function flagMissingCarrierCost(db: Db, omsOrderId: string): Promise<boolean> {
  const order = await db.omsOrder.findUnique({
    where: { id: omsOrderId },
    select: { id: true, companyId: true, orderNumber: true, outboundOrderId: true },
  });
  if (!order?.outboundOrderId) return false;
  const shipments = await db.carrierShipment.findMany({
    where: { outboundOrderId: order.outboundOrderId },
    select: SHIPMENT_COST_SELECT,
  });
  const active = pickActiveCarrierShipment(shipments);
  if (!active) return false;
  const cost = orderCarrierCost([active], await todaysCostRate(db, [active]));
  if (cost.usd != null) return false;
  await flagMissingValue(db, {
    companyId: order.companyId,
    entityType: 'oms_order',
    entityId: order.id,
    entityLabel: order.orderNumber,
    field: CARRIER_COST_FIELD,
    reason: cost.missing ?? 'no_cost',
    defaultValue: null,
  });
  return true;
}

/**
 * FIN-0036: stores a verified carrier cost from a carrier event. The same event never applies twice
 * and an older event never overwrites a newer value (decideCarrierCostUpdate). The carrier value is
 * always recorded; a manual cost keeps winning (effectiveCarrierCost).
 */
export async function applyCarrierCostEvent(
  db: Db,
  carrierShipment: {
    id: string;
    shippingCost?: unknown;
    currency?: string | null;
    shippingCostEventAt?: Date | null;
    quotedCurrency?: string | null;
  },
  event: CarrierCostEvent,
): Promise<string> {
  const applied = await db.carrierCostChange.findMany({
    where: { carrierShipmentId: carrierShipment.id, applied: true, externalEventId: { not: null } },
    select: { externalEventId: true },
  });
  const currentAmount = carrierShipment.shippingCost == null ? null : Number(carrierShipment.shippingCost);
  const decision = decideCarrierCostUpdate({
    providerCode: event.providerCode,
    raw: event.rawPayload,
    externalEventId: event.externalEventId,
    eventAt: event.timestamp ?? null,
    stored: {
      amount: currentAmount != null && Number.isFinite(currentAmount) ? currentAmount : null,
      currency: carrierShipment.currency ?? null,
      quoteCurrency: carrierShipment.quotedCurrency ?? null,
      eventAt: carrierShipment.shippingCostEventAt ?? null,
      appliedEventIds: applied.map((r) => r.externalEventId).filter((id): id is string => Boolean(id)),
    },
  });
  if (decision.action !== 'applied') return decision.action;

  const eventAt = event.timestamp ?? new Date();
  await db.carrierShipment.update({
    where: { id: carrierShipment.id },
    data: {
      shippingCost: decision.amount,
      ...(decision.currency ? { currency: decision.currency } : {}),
      shippingCostEventAt: eventAt,
      shippingCostSource: event.costSource ?? 'webhook',
    },
  });
  await db.carrierCostChange.create({
    data: {
      carrierShipmentId: carrierShipment.id,
      previousAmount: decision.previousAmount,
      previousCurrency: decision.previousCurrency,
      amount: decision.amount,
      currency: decision.currency,
      providerCode: event.providerCode,
      externalEventId: event.externalEventId ?? null,
      eventAt,
      source: event.costSource ?? 'webhook',
      applied: true,
    },
  });
  await refreshCarrierCost(db, carrierShipment.id);
  return 'carrier_cost_updated';
}

/**
 * Owner 2026-12-12: right after a carrier accepts a shipment, store its first quote (never changed
 * afterwards) and start the actual carrier fee equal to it; a different price in the create reply is
 * recorded as the carrier's first update. Runs once per shipment (skipped when a quote is stored).
 * No event time is stored, so the carrier's later updates are never mistaken for older ones.
 */
export async function recordShipmentQuoteAndInitialFee(
  db: Db,
  params: {
    carrierShipmentId: string;
    providerCode: string;
    quote: { amount: number | null | undefined; currency: string | null | undefined } | null;
    bookingRaw: unknown;
  },
): Promise<'recorded' | 'no_quote' | 'already_recorded'> {
  const plan = planInitialCarrierFee({ providerCode: params.providerCode, quote: params.quote, bookingRaw: params.bookingRaw });
  if (!plan.quoted || !plan.actual) return 'no_quote';
  const last = plan.changes[plan.changes.length - 1];
  // Only a shipment with no quote and no fee yet (runs once; never overwrites a carrier/manual value).
  const res = await db.carrierShipment.updateMany({
    where: { id: params.carrierShipmentId, quotedAmount: null, shippingCost: null },
    data: {
      quotedAmount: plan.quoted.amount,
      quotedCurrency: plan.quoted.currency,
      shippingCost: plan.actual.amount,
      currency: plan.actual.currency,
      shippingCostEventAt: null,
      shippingCostSource: last.source,
    },
  });
  if (res.count === 0) return 'already_recorded';
  for (const change of plan.changes) {
    await db.carrierCostChange.create({
      data: {
        carrierShipmentId: params.carrierShipmentId,
        previousAmount: change.previous?.amount ?? null,
        previousCurrency: change.previous?.currency ?? null,
        amount: change.next.amount,
        currency: change.next.currency,
        providerCode: params.providerCode,
        externalEventId: null,
        eventAt: new Date(),
        source: change.source,
        applied: true,
      },
    });
  }
  await refreshCarrierCost(db, params.carrierShipmentId);
  return 'recorded';
}

async function activeShipmentOf(db: Db, omsOrderId: string) {
  const order = await db.omsOrder.findUnique({
    where: { id: omsOrderId },
    select: { id: true, companyId: true, orderNumber: true, outboundOrderId: true },
  });
  if (!order) throw new NotFoundException(`OMS order ${omsOrderId} not found.`);
  const shipments = order.outboundOrderId
    ? await db.carrierShipment.findMany({ where: { outboundOrderId: order.outboundOrderId }, select: SHIPMENT_COST_SELECT })
    : [];
  const shipment = pickActiveCarrierShipment(shipments);
  if (!shipment) throw new BadRequestException('Order has no active carrier shipment to adjust.');
  return { order, shipment };
}

function needReason(reason: string | null | undefined): string {
  const r = (reason ?? '').trim();
  if (r.length < 3) throw new BadRequestException('A reason is required when adjusting the carrier cost.');
  return r;
}

function parseRate(fxRate: number | null | undefined, fxRateDate?: string | null) {
  if (fxRate == null || !Number.isFinite(fxRate) || fxRate <= 0) {
    throw new BadRequestException('Enter the exchange rate (SYP per 1 USD, above 0) for an SYP carrier cost.');
  }
  const date = fxRateDate ? new Date(`${fxRateDate.slice(0, 10)}T00:00:00Z`) : new Date();
  if (Number.isNaN(date.getTime())) throw new BadRequestException('The exchange rate date is not valid.');
  return { costFxRate: new Prisma.Decimal(String(fxRate)), costFxRateDate: new Date(date.toISOString().slice(0, 10)) };
}

function snapshot(row: ShipmentCostRow, effective: EffectiveCarrierCost) {
  return {
    shipmentId: row.id,
    carrierAmount: row.shippingCost?.toString() ?? null,
    carrierCurrency: row.currency,
    manualAmount: row.manualCostAmount?.toString() ?? null,
    manualCurrency: row.manualCostCurrency,
    fxRate: row.costFxRate?.toString() ?? null,
    fxRateDate: row.costFxRateDate?.toISOString().slice(0, 10) ?? null,
    usd: effective.usd,
    source: effective.source,
  };
}

export type ManualCarrierCostInput = {
  omsOrderId: string;
  amount: number;
  currency?: string | null;
  fxRate?: number | null;
  fxRateDate?: string | null;
  reason: string;
};

/**
 * FIN-0039 / FIN-0213: an admin's carrier cost, in USD or SYP. D-183: a rate may come with it and then wins; without
 * one the rate of the settlement counts, never the one typed for the cost before.
 * It wins over the carrier value, keeps the original amount, and is audited with its reason.
 */
export async function setManualCarrierCost(db: Db, actor: AuthPrincipal, input: ManualCarrierCostInput) {
  const reason = needReason(input.reason);
  if (typeof input.amount !== 'number' || !Number.isFinite(input.amount) || input.amount < 0) {
    throw new BadRequestException('Carrier cost must be a valid non-negative number.');
  }
  const currency = isUsd(input.currency) ? 'USD' : carrierPriceCurrency(null, input.currency);
  if (currency !== 'USD' && currency !== 'SYP_NEW') {
    throw new BadRequestException('A carrier cost is entered in USD or SYP.');
  }
  const { order, shipment } = await activeShipmentOf(db, input.omsOrderId);
  const before = effectiveCarrierCost(shipment);
  const rate = currency === 'USD' ? null : input.fxRate == null ? { costFxRate: null, costFxRateDate: null } : parseRate(input.fxRate, input.fxRateDate);
  const amount = new Prisma.Decimal(String(input.amount));
  await db.carrierShipment.update({
    where: { id: shipment.id },
    data: {
      manualCostAmount: amount,
      manualCostCurrency: currency,
      manualCostReason: reason,
      manualCostAt: new Date(),
      manualCostBy: actor.id,
      shippingCostSource: 'manual',
      ...(rate ?? {}),
    },
  });
  const after = await refreshCarrierCost(db, shipment.id, actor.id);
  await db.carrierCostChange.create({
    data: {
      carrierShipmentId: shipment.id,
      previousAmount: before.originalAmount == null ? null : new Prisma.Decimal(before.originalAmount),
      previousCurrency: before.originalCurrency,
      amount,
      currency,
      providerCode: shipment.providerCode,
      eventAt: new Date(),
      source: 'manual',
      applied: true,
      skipReason: reason,
    },
  });
  await recordFinanceAudit(db, actor, {
    action: FINANCE_AUDIT_ACTIONS.CARRIER_COST_ADJUSTED,
    resourceType: 'oms_order',
    resourceId: order.id,
    companyId: order.companyId,
    reason,
    before: snapshot(shipment, before),
    after: { ...snapshot(shipment, after), manualAmount: amount.toString(), manualCurrency: currency },
  });
  return { order, shipmentId: shipment.id, providerCode: shipment.providerCode, before, after };
}

/** FIN-0213: the admin's rate (and its date) for the shipment's SYP cost, audited. */
export async function setCarrierCostRate(
  db: Db,
  actor: AuthPrincipal,
  input: { omsOrderId: string; fxRate: number; fxRateDate?: string | null; reason: string },
) {
  const reason = needReason(input.reason);
  const { order, shipment } = await activeShipmentOf(db, input.omsOrderId);
  const before = effectiveCarrierCost(shipment);
  if (before.originalCurrency == null || before.originalCurrency === 'USD') {
    throw new BadRequestException('This order has no SYP carrier cost to convert.');
  }
  const rate = parseRate(input.fxRate, input.fxRateDate);
  await db.carrierShipment.update({ where: { id: shipment.id }, data: rate });
  const after = await refreshCarrierCost(db, shipment.id, actor.id);
  await recordFinanceAudit(db, actor, {
    action: FINANCE_AUDIT_ACTIONS.CARRIER_COST_ADJUSTED,
    resourceType: 'oms_order',
    resourceId: order.id,
    companyId: order.companyId,
    reason,
    before: snapshot(shipment, before),
    after: { ...snapshot(shipment, after), fxRate: rate.costFxRate.toString(), fxRateDate: after.fxRateDate },
  });
  return { order, shipmentId: shipment.id, providerCode: shipment.providerCode, before, after };
}

/**
 * Owner 2026-12-12: shipments sent before the quote/actual-fee rule have no quote and showed
 * "Actual carrier cost: Missing". Gives each live carrier shipment its first quote (the order's saved
 * quote when it is for the same carrier, else the price in the carrier's booking reply) and starts the
 * actual fee from it, exactly like a new send. Shipments that already have a quote, a carrier fee or
 * a manual fee are never touched, so running it again changes nothing. Returns how many were set.
 */
export async function catchUpShipmentQuotes(db: Db): Promise<number> {
  const rows = await db.carrierShipment.findMany({
    where: {
      supersededAt: null,
      quotedAmount: null,
      shippingCost: null,
      manualCostAmount: null,
      externalAwb: { not: null },
      status: CarrierShipmentStatus.created,
      providerCode: { not: 'manual' },
    },
    select: {
      id: true,
      providerCode: true,
      rawResultMeta: true,
      outboundOrder: {
        select: { shippingProviderCode: true, shippingQuotedPrice: true, shippingQuotedCurrency: true },
      },
    },
    take: 5000,
  });
  let recorded = 0;
  for (const row of rows) {
    const ob = row.outboundOrder;
    const saved = ob?.shippingQuotedPrice != null ? Number(ob.shippingQuotedPrice) : NaN;
    const sameCarrier =
      (ob?.shippingProviderCode ?? '').trim().toUpperCase() === (row.providerCode ?? '').trim().toUpperCase();
    const quote =
      sameCarrier && Number.isFinite(saved) && saved > 0 && ob?.shippingQuotedCurrency?.trim()
        ? { amount: saved, currency: ob.shippingQuotedCurrency.trim().toUpperCase() }
        : null;
    const res = await recordShipmentQuoteAndInitialFee(db, {
      carrierShipmentId: row.id,
      providerCode: row.providerCode,
      quote,
      bookingRaw: row.rawResultMeta,
    });
    if (res === 'recorded') recorded++;
  }
  return recorded;
}

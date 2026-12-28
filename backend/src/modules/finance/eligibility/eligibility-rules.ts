import {
  CodRecordStatus,
  InboundOrderStatus,
  OmsOrderStatus,
  OmsPaymentMethod,
  OutboundOrderStatus,
} from '@prisma/client';

/**
 * Milestone 9 (Eligibility): the one place that decides whether an order can go on a settlement
 * line (TARGET.md R-030, R-031, R-033, R-063). Pure functions over plain facts, so the settlement
 * builder (Milestone 10), the admin preview and any total use exactly the same rule.
 *
 * "Eligible" does not mean "unsettled": the settlement builder removes items already on a line.
 */

export type EligibleKind = 'inbound' | 'outbound' | 'oms';

export type EligibilityBasis =
  /** FIN-0078: inbound received in full (completed). */
  | 'inbound_completed'
  /** FIN-0079: plain outbound (no OMS order) left the warehouse. */
  | 'outbound_dispatched'
  /** FIN-0080: delivered COD order whose COD is Available. */
  | 'oms_delivered_cod_available'
  /** FIN-0080: delivered order paid in advance or on credit (no COD). */
  | 'oms_delivered_no_cod'
  /** FIN-0081: returned order received back: fees only, no COD, no COD fee. */
  | 'oms_returned';

export type ExclusionReason =
  /** FIN-0184: cancelled at any stage (single rule, see `cancellationExclusion`). */
  | 'cancelled'
  /** FIN-0079 (Q-21): an outbound made from an OMS order is charged once, as the OMS order. */
  | 'charged_as_oms'
  /** Inbound not completed yet. */
  | 'not_completed'
  /** Outbound has not left the warehouse yet. */
  | 'not_dispatched'
  /** D-171: saved with the code SYP before D-160. Which lira was meant is never guessed. */
  | 'old_currency'
  /** Outbound fulfilled outside the warehouse: no fulfillment by Emdad. */
  | 'externally_fulfilled'
  /** OMS order still in progress (processing, shipped, out for delivery, failed delivery). */
  | 'in_progress'
  /** FIN-0080: delivered COD order whose COD is not Available (Pending, invalidated, returned). */
  | 'cod_not_available'
  /** FIN-0080: delivered COD order with no COD record (generation failed: Retry COD). */
  | 'cod_missing'
  /** The COD is already settled (or paid out under the old system). */
  | 'already_settled'
  /** FIN-0081: return created but not received by the warehouse yet. */
  | 'return_not_received'
  /** D-111: the fee was fixed while the plan had no rule for this order type; settling it at 0 would lose money. */
  | 'fee_rule_missing';

export type EligibilityDecision =
  | { eligible: true; basis: EligibilityBasis; eligibleAt: Date | null }
  | { eligible: false; reason: ExclusionReason };

/**
 * FIN-0076 (Q-09): the outbound statuses that mean the goods left the warehouse. The moment is the
 * outbound `shipped_at` timestamp, written once when the outbound first reaches one of them
 * (database trigger, migration 20270126120000_finance_m9_left_warehouse) and never overwritten.
 */
export const OUTBOUND_LEFT_STATUSES: readonly OutboundOrderStatus[] = [
  OutboundOrderStatus.shipped,
  OutboundOrderStatus.out_for_delivery,
  OutboundOrderStatus.delivered,
  OutboundOrderStatus.returned,
];

/** OMS statuses of a delivered order (`completed` is a legacy final status after delivery). */
export const OMS_DELIVERED_STATUSES: readonly OmsOrderStatus[] = [OmsOrderStatus.delivered, OmsOrderStatus.completed];

/** OMS statuses that can be eligible at all; the service reads only these as candidates. */
export const OMS_CANDIDATE_STATUSES: readonly OmsOrderStatus[] = [...OMS_DELIVERED_STATUSES, OmsOrderStatus.returned];

/**
 * FIN-0184: THE cancellation exclusion. Every eligibility function calls this first, so a cancelled
 * order is never eligible whatever its stored shipping fee, COD amount, carrier cost or fee snapshot.
 *
 * Milestone 7 (cancellation and revert) extends this function only, with the cancellation record
 * of FIN-0196: an OMS order with a record that was not reverted stays excluded whatever status
 * something else wrote on it later. No caller keeps its own list. An OMS order rejected before
 * approval is cancelled too (legacy `rejected`); an OMS order whose outbound was cancelled counts as
 * cancelled even if the OMS status was not updated.
 */
export const CANCELLED_STATUSES = {
  oms: [OmsOrderStatus.cancelled, OmsOrderStatus.rejected] as readonly OmsOrderStatus[],
  outbound: [OutboundOrderStatus.cancelled] as readonly OutboundOrderStatus[],
  inbound: [InboundOrderStatus.cancelled] as readonly InboundOrderStatus[],
};

export type CancellationFacts =
  | { kind: 'oms'; status: OmsOrderStatus; outboundStatus?: OutboundOrderStatus | null; openCancellation?: boolean }
  | { kind: 'outbound'; status: OutboundOrderStatus }
  | { kind: 'inbound'; status: InboundOrderStatus };

export function cancellationExclusion(facts: CancellationFacts): 'cancelled' | null {
  switch (facts.kind) {
    case 'oms':
      if (CANCELLED_STATUSES.oms.includes(facts.status)) return 'cancelled';
      if (facts.openCancellation) return 'cancelled';
      if (facts.outboundStatus && CANCELLED_STATUSES.outbound.includes(facts.outboundStatus)) return 'cancelled';
      return null;
    case 'outbound':
      return CANCELLED_STATUSES.outbound.includes(facts.status) ? 'cancelled' : null;
    case 'inbound':
      return CANCELLED_STATUSES.inbound.includes(facts.status) ? 'cancelled' : null;
  }
}

/** FIN-0078: inbound eligible from `completedAt`; never before; cancelled never. */
export function inboundEligibility(o: { status: InboundOrderStatus; completedAt: Date | null }): EligibilityDecision {
  const cancelled = cancellationExclusion({ kind: 'inbound', status: o.status });
  if (cancelled) return { eligible: false, reason: cancelled };
  if (o.status !== InboundOrderStatus.completed) return { eligible: false, reason: 'not_completed' };
  return { eligible: true, basis: 'inbound_completed', eligibleAt: o.completedAt };
}

/**
 * FIN-0079: a plain outbound is eligible once it left the warehouse (FIN-0076), and stays eligible
 * when delivered or returned (R-030). An outbound with an OMS order is never eligible as outbound.
 */
export function outboundEligibility(o: {
  status: OutboundOrderStatus;
  shippedAt: Date | null;
  hasOmsOrder: boolean;
}): EligibilityDecision {
  const cancelled = cancellationExclusion({ kind: 'outbound', status: o.status });
  if (cancelled) return { eligible: false, reason: cancelled };
  if (o.hasOmsOrder) return { eligible: false, reason: 'charged_as_oms' };
  if (o.status === OutboundOrderStatus.externally_fulfilled) return { eligible: false, reason: 'externally_fulfilled' };
  if (!OUTBOUND_LEFT_STATUSES.includes(o.status)) return { eligible: false, reason: 'not_dispatched' };
  return { eligible: true, basis: 'outbound_dispatched', eligibleAt: o.shippedAt };
}

export type OmsEligibilityFacts = {
  status: OmsOrderStatus;
  paymentMethod: OmsPaymentMethod | null;
  deliveredAt: Date | null;
  returnedAt: Date | null;
  outboundStatus?: OutboundOrderStatus | null;
  /** FIN-0196: a cancellation record that was not reverted. */
  openCancellation?: boolean;
  cod: { status: CodRecordStatus; availableAt: Date | null } | null;
};

/** Orders without a payment method are treated as COD when they carry a COD record (legacy rows). */
function isCodOrder(o: OmsEligibilityFacts): boolean {
  if (o.paymentMethod) return o.paymentMethod === OmsPaymentMethod.COD;
  return o.cod !== null;
}

/**
 * FIN-0080 / FIN-0081 / FIN-0184: an OMS order is eligible only when
 * - delivered and, for a COD order, its COD is Available (eligible from the later of delivery and
 *   Available); a prepaid or credit order from delivery;
 * - returned (received back by the warehouse): fees only;
 * and never when cancelled, still in progress, or waiting for the return to be received.
 */
export function omsEligibility(o: OmsEligibilityFacts): EligibilityDecision {
  const cancelled = cancellationExclusion({
    kind: 'oms',
    status: o.status,
    outboundStatus: o.outboundStatus,
    openCancellation: o.openCancellation,
  });
  if (cancelled) return { eligible: false, reason: cancelled };

  if (OMS_DELIVERED_STATUSES.includes(o.status)) {
    if (!isCodOrder(o)) return { eligible: true, basis: 'oms_delivered_no_cod', eligibleAt: o.deliveredAt };
    if (!o.cod) return { eligible: false, reason: 'cod_missing' };
    if (o.cod.status === CodRecordStatus.settled || o.cod.status === CodRecordStatus.paid_out) {
      return { eligible: false, reason: 'already_settled' };
    }
    if (o.cod.status !== CodRecordStatus.available) return { eligible: false, reason: 'cod_not_available' };
    return { eligible: true, basis: 'oms_delivered_cod_available', eligibleAt: latest(o.cod.availableAt, o.deliveredAt) };
  }
  if (o.status === OmsOrderStatus.returned) return { eligible: true, basis: 'oms_returned', eligibleAt: o.returnedAt };
  if (o.status === OmsOrderStatus.return_pending_receipt) return { eligible: false, reason: 'return_not_received' };
  return { eligible: false, reason: 'in_progress' };
}

function latest(a: Date | null, b: Date | null): Date | null {
  if (!a) return b;
  if (!b) return a;
  return a.getTime() >= b.getTime() ? a : b;
}

/**
 * Period filter on the eligibility moment: `from` inclusive, `to` exclusive. An item whose moment
 * is unknown (legacy rows without the timestamp) is never dropped silently: it is kept and flagged.
 */
export function inPeriod(eligibleAt: Date | null, from?: Date | null, to?: Date | null): boolean {
  if (!eligibleAt) return true;
  if (from && eligibleAt.getTime() < from.getTime()) return false;
  if (to && eligibleAt.getTime() >= to.getTime()) return false;
  return true;
}

export const EXCLUSION_REASON_TEXT: Record<ExclusionReason, { en: string; ar: string }> = {
  cancelled: { en: 'Cancelled: never eligible', ar: 'ملغى: غير مؤهل أبداً' },
  charged_as_oms: { en: 'Part of an OMS order: charged once, as the OMS order', ar: 'جزء من طلب متجر: يُحتسب مرة واحدة كطلب متجر' },
  not_completed: { en: 'Inbound not completed yet', ar: 'الإدخال لم يكتمل بعد' },
  not_dispatched: { en: 'Has not left the warehouse yet', ar: 'لم يغادر المستودع بعد' },
  externally_fulfilled: { en: 'Fulfilled outside the warehouse', ar: 'نُفذ خارج المستودع' },
  in_progress: { en: 'Still in progress (not delivered or returned)', ar: 'قيد التنفيذ (لم يُسلَّم أو يُرجَع)' },
  cod_not_available: { en: 'COD is not Available yet', ar: 'مبلغ التحصيل غير متاح بعد' },
  cod_missing: { en: 'COD record missing: use Retry COD', ar: 'سجل التحصيل مفقود: استخدم إعادة إنشاء التحصيل' },
  already_settled: { en: 'COD already settled', ar: 'تمت تسوية مبلغ التحصيل مسبقاً' },
  fee_rule_missing: { en: 'Fee missing: plan has no rule for this order type', ar: 'الرسوم مفقودة: لا توجد في الخطة قاعدة لهذا النوع من الطلبات' },
  old_currency: { en: 'Saved before the change: a super admin must decide', ar: 'حُفظ قبل التغيير: القرار لمدير النظام' },
  return_not_received: { en: 'Return not received by the warehouse yet', ar: 'لم يستلم المستودع المرتجع بعد' },
};

/** D-171: until lira orders can be settled (B2). */
export const SYP_NOT_READY_TEXT = { en: 'SYP orders: not ready yet', ar: 'طلبات الليرة السورية: غير جاهزة بعد' };

const MISSING_TYPE: Record<EligibleKind, { en: string; ar: string }> = {
  inbound: { en: 'inbound', ar: 'الوارد' },
  outbound: { en: 'outbound', ar: 'الصادر' },
  oms: { en: 'OMS', ar: 'المتجر' },
};

/** D-111: a fee snapshot fixed without a rule (or without any plan) is not a price. */
export function feeRuleMissing(snapshotRule: unknown): boolean {
  const r = snapshotRule as { missingRule?: unknown; missingPlan?: unknown } | null | undefined;
  return r?.missingRule === true || r?.missingPlan === true;
}

export function feeRuleMissingText(kind: EligibleKind): { en: string; ar: string } {
  return {
    en: `Fee missing: plan has no rule for ${MISSING_TYPE[kind].en}`,
    ar: `الرسوم مفقودة: لا توجد في الخطة قاعدة لطلبات ${MISSING_TYPE[kind].ar}`,
  };
}

/**
 * D-151 (owner 2026-12-20): the one place that applies the money of a staff order edit, inside the
 * caller's transaction. Which path is taken depends only on where the order's money already is:
 *   - on no settlement, or on a Draft: the COD record gets an audited correction of the difference and the
 *     draft line follows at once;
 *   - on an Issued settlement (not paid yet): the same, and that settlement's line and totals follow;
 *   - on a Settled settlement, or in a currency of it that is already paid (D-175): the COD record and the settlement never change. The difference is stored and
 *     added to the client's next settlement (`syncOrderEditCorrections`).
 * D-170: an order paid as a returned order has its fees on that Settled settlement and its COD elsewhere: not
 * paid yet, or on the later line that carries it. Each part then follows its own place.
 * D-177: every part stays in the currency of the order. The new dollar shipping price of a lira order counts at the rate
 * of the settlement its line is on. After payment the difference is stored in lira and never meets a rate again.
 * The order row itself is written by the caller.
 */
import { CodRecordStatus, Prisma, Settlement, SettlementLine } from '@prisma/client';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { InvalidStateException } from '../../common/errors/domain-exceptions';
import { FINANCE_AUDIT_ACTIONS, recordFinanceAudit } from '../../common/finance/finance-audit';
import { MoneyInput, roundMoney } from '../../common/money/money';
import { activeNewSypPerUsd } from '../../common/money/money-settings';
import { feeInLira, storedCurrency, type OrderCurrency } from '../../common/money/order-currency';
import { paidWithoutCod } from './late-cod';
import { AmountEditPlan, codFeePercentOf, lineAfterAmountEdit, readAmountOverrides } from './settlement-amounts';
import { rateInUse } from './settlement-lira';
import { isLinePaid, lineCurrency, settlementTotalsByCurrency } from './settlement-parts';
import { lineAmounts } from './settlement-rules';
import {
  CorrectionKind,
  CorrectionRow,
  correctionDescription,
  effectiveAmounts,
  movedCod,
  planCorrections,
} from './order-edit-money.rules';

type Tx = Prisma.TransactionClient;

export type EditMoneySource = 'oms_order' | 'outbound_order' | 'inbound_order';
export type EditMoneyState = 'none' | 'draft' | 'issued' | 'settled';

const AUTO_REASON = 'Order edited after it was settled';

type ActiveLine = SettlementLine & {
  settlement: Pick<Settlement, 'id' | 'number' | 'status' | 'newSypPerUsd' | 'sypPaidAt' | 'usdPaidAt'>;
};
const WITH_SETTLEMENT = { settlement: { select: { id: true, number: true, status: true, newSypPerUsd: true, sypPaidAt: true, usdPaidAt: true } } } satisfies Prisma.SettlementLineInclude;

/** D-175: where the money of a line is. A paid currency is `settled`, also while the other currency is open. */
const stateOf = (l: ActiveLine): EditMoneyState => (isLinePaid(l, l.settlement) ? 'settled' : (l.settlement.status as EditMoneyState));

async function activeLineOf(tx: Tx, sourceType: EditMoneySource, sourceId: string): Promise<ActiveLine | null> {
  return (await tx.settlementLine.findFirst({
    where: { sourceType, sourceId, removedAt: null },
    include: WITH_SETTLEMENT,
  })) as ActiveLine | null;
}

/** Where the order's COD is: on the order's own line, or apart from its fees (D-170). */
async function codPlaceOf(
  tx: Tx,
  sourceId: string,
  line: ActiveLine | null,
  codStatus: CodRecordStatus | undefined,
): Promise<{ line: ActiveLine | null; state: EditMoneyState }> {
  const codPaid = codStatus === CodRecordStatus.settled || codStatus === CodRecordStatus.paid_out;
  const place = (l: ActiveLine | null) => ({ line: l, state: l ? stateOf(l) : codPaid ? ('settled' as const) : ('none' as const) });
  if (!line || stateOf(line) !== 'settled' || !paidWithoutCod(line)) return place(line);
  const own = (await tx.settlementLine.findFirst({
    where: { lineType: 'correction', codRecord: { omsOrderId: sourceId }, removedAt: null },
    include: WITH_SETTLEMENT,
  })) as ActiveLine | null;
  if (own) return place(own);
  // Before D-170 an edit of such an order already sent a COD to the next settlement: it stays there.
  const edited = await tx.orderEditCorrection.aggregate({ where: { sourceId, kind: 'cod' }, _sum: { difference: true } });
  return edited._sum.difference?.gt(0) ? place(line) : place(null);
}

/**
 * Locks the settlements the order is on before the order row, in the same order as settling does
 * (settlement, then order), so an edit and a payment of the same settlement wait for each other.
 */
export async function lockSettlementOfOrder(tx: Tx, sourceType: EditMoneySource, sourceId: string): Promise<void> {
  await tx.$queryRaw`
    SELECT s.id FROM settlements s
    WHERE s.id IN (SELECT l.settlement_id FROM settlement_lines l
                   WHERE l.source_type = ${sourceType} AND l.source_id = ${sourceId}::uuid AND l.removed_at IS NULL
                   UNION ALL
                   SELECT l.settlement_id FROM settlement_lines l JOIN cod_records c ON c.id = l.cod_record_id
                   WHERE ${sourceType} = 'oms_order' AND c.oms_order_id = ${sourceId}::uuid AND l.removed_at IS NULL)
    ORDER BY s.id
    FOR UPDATE`;
}

/** Where the order's money is now; shown in the edit window before saving. */
export async function orderMoneyState(tx: Tx, sourceType: EditMoneySource, sourceId: string) {
  const line = await activeLineOf(tx, sourceType, sourceId);
  const cod =
    sourceType === 'oms_order'
      ? await tx.codRecord.findUnique({ where: { omsOrderId: sourceId }, select: { status: true } })
      : null;
  const paid = cod?.status === CodRecordStatus.settled || cod?.status === CodRecordStatus.paid_out;
  const state: EditMoneyState = line ? stateOf(line) : paid ? 'settled' : 'none';
  const codPlace = await codPlaceOf(tx, sourceId, line, cod?.status);
  const fixed = codPlace.line ?? line;
  const pct = fixed && readAmountOverrides(fixed.amountOverrides).codFee === undefined ? codFeePercentOf(fixed.ruleSnapshot) : null;
  const paidOn = [line, codPlace.state === 'settled' ? codPlace.line : null].flatMap((l) => l?.settlement.number ?? []);
  return {
    state,
    settlementNumber: [...new Set(paidOn)].join(', ') || null,
    codFeePercent: pct?.toString() ?? null,
    /** D-170: where the COD is; differs from `state` when the order was paid as a returned order. */
    codState: codPlace.state,
  };
}

export type OrderEditMoneyResult = {
  state: EditMoneyState;
  /** D-170: where the COD is; differs from `state` when the order was paid as a returned order. */
  codState?: EditMoneyState;
  settlementNumber: string | null;
  /** Amount that goes to the client's next settlement because of this edit (client view). */
  nextSettlementAmount: string | null;
  /** The Draft that already carries it, if the client has one. */
  draftNumber: string | null;
};

export async function applyOrderEditMoney(
  tx: Tx,
  user: AuthPrincipal,
  p: {
    sourceType: EditMoneySource;
    sourceId: string;
    companyId: string;
    orderNumber: string;
    /** The order's COD before and after (0 when it is not a COD order); omit when the COD did not change. */
    cod?: { before: MoneyInput; after: MoneyInput };
    shippingFee?: { before: MoneyInput; after: MoneyInput };
    reason: string;
  },
): Promise<OrderEditMoneyResult> {
  const codDelta = p.cod ? roundMoney(p.cod.after).minus(roundMoney(p.cod.before)) : new Prisma.Decimal(0);
  const feeDelta = p.shippingFee ? roundMoney(p.shippingFee.after).minus(roundMoney(p.shippingFee.before)) : new Prisma.Decimal(0);
  const line = await activeLineOf(tx, p.sourceType, p.sourceId);
  const cod =
    p.sourceType === 'oms_order'
      ? await tx.codRecord.findUnique({
          where: { omsOrderId: p.sourceId },
          include: { adjustments: { select: { amount: true } } },
        })
      : null;
  const codCurrent = cod ? cod.adjustments.reduce((t, a) => t.plus(a.amount), cod.originalAmount) : null;
  const codPaid = cod?.status === CodRecordStatus.settled || cod?.status === CodRecordStatus.paid_out;
  const state: EditMoneyState = line ? stateOf(line) : codPaid ? 'settled' : 'none';
  const codPlace = await codPlaceOf(tx, p.sourceId, line, cod?.status);
  const result: OrderEditMoneyResult = {
    state,
    codState: codPlace.state,
    settlementNumber: line?.settlement.number ?? null,
    nextSettlementAmount: null,
    draftNumber: null,
  };
  if (codDelta.isZero() && feeDelta.isZero()) return result;

  // Already paid: the settlement and its COD stay, the difference waits for the client's next settlement.
  const paidCod = !codDelta.isZero() && codPlace.state === 'settled';
  const paidFee = !feeDelta.isZero() && state === 'settled';
  if (paidCod || paidFee) {
    const earlier = await tx.orderEditCorrection.findMany({ where: { sourceId: p.sourceId }, select: { kind: true, difference: true } });
    const stored: CorrectionRow[] = [];
    const store = async (paid: ActiveLine | null, next: { cod?: Prisma.Decimal; shippingFee?: Prisma.Decimal }) => {
      const currency = paid ? lineCurrency(paid) : currencyWithoutLine(cod?.currency, !!next.shippingFee);
      const now = effectiveAmounts(
        paid
          ? { cod: paid.codAmount, codFee: paid.codFee, shippingFee: paid.shippingFee }
          : // Paid before settlements existed: only its COD is known.
            { cod: codCurrent ?? 0, codFee: 0, shippingFee: p.shippingFee?.before ?? 0 },
        paid ? earlier : earlier.filter((c) => c.kind !== 'shipping_fee'),
      );
      const overridden = paid ? readAmountOverrides(paid.amountOverrides).codFee !== undefined : true;
      const rows = planCorrections(
        now,
        {
          ...(next.cod ? { cod: movedCod(now.cod, next.cod) } : {}),
          // D-177: in lira the new price at the first rate, compared with what the shop was really charged.
          ...(next.shippingFee
            ? { shippingFee: currency === 'SYP_NEW' ? feeInLira(p.shippingFee!.after, paid!.settlement.newSypPerUsd ?? 0) : movedCod(now.shippingFee, next.shippingFee) }
            : {}),
        },
        paid && !overridden ? codFeePercentOf(paid.ruleSnapshot) : null,
        currency,
      );
      if (rows.length) await storeCorrections(tx, user, p, rows, paid, currency);
      stored.push(...rows);
    };
    if (paidCod) await store(codPlace.line, { cod: codDelta });
    if (paidFee) await store(line, { shippingFee: feeDelta });
    if (stored.length) {
      result.nextSettlementAmount = stored.reduce((t, r) => t.plus(r.difference), new Prisma.Decimal(0)).toFixed(2);
      result.draftNumber = await addToOpenDraft(tx, user, p);
    }
  }

  // Not paid yet: the COD record is corrected by the difference (never rewritten).
  let codAfter: Prisma.Decimal | null = null;
  if (!codDelta.isZero() && !paidCod) {
    // An invalidated record waits for the next delivery and comes back with this amount (D-170).
    const open: CodRecordStatus[] = [CodRecordStatus.pending, CodRecordStatus.available, CodRecordStatus.invalidated];
    if (cod && codCurrent && open.includes(cod.status)) {
      codAfter = movedCod(codCurrent, codDelta);
      const diff = codAfter.minus(codCurrent);
      if (!diff.isZero()) {
        await tx.codAdjustment.create({ data: { codRecordId: cod.id, amount: diff, reason: p.reason, createdBy: user.id } });
      }
    }
    if (p.sourceType === 'oms_order') {
      await recordFinanceAudit(tx, user, {
        action: FINANCE_AUDIT_ACTIONS.COD_ADJUSTED,
        resourceType: cod ? 'cod_record' : 'oms_order',
        resourceId: cod ? cod.id : p.sourceId,
        companyId: p.companyId,
        reason: p.reason,
        before: { currentAmount: codCurrent?.toFixed(2) ?? null, orderCodAmount: roundMoney(p.cod!.before).toFixed(2) },
        after: {
          currentAmount: (codAfter ?? codCurrent)?.toFixed(2) ?? null,
          orderCodAmount: roundMoney(p.cod!.after).toFixed(2),
          adjustment: codDelta.toFixed(2),
          kind: 'order_edit',
        },
      });
    }
  }
  // A line that is not paid yet follows at once.
  const isOpen = (l: ActiveLine | null): l is ActiveLine => !!l && ['draft', 'issued'].includes(stateOf(l));
  const codPlan: AmountEditPlan =
    codAfter && isOpen(codPlace.line) && codPlace.line.codRecordId && !codAfter.equals(codPlace.line.codAmount) ? { codAmount: codAfter } : {};
  const feePlan: AmountEditPlan = isOpen(line) && p.shippingFee && !feeDelta.isZero() ? { shippingFee: roundMoney(p.shippingFee.after) } : {};
  const apart = codPlace.line?.id !== line?.id;
  if (isOpen(line)) await followOnLine(tx, user, line, apart ? feePlan : { ...codPlan, ...feePlan }, p.reason);
  if (apart && isOpen(codPlace.line)) await followOnLine(tx, user, codPlace.line, codPlan, p.reason);
  return result;
}

/** A Draft or Issued line takes the order's new amounts, with a settlement event and the new totals. */
async function followOnLine(tx: Tx, user: AuthPrincipal, line: ActiveLine, edit: AmountEditPlan, reason: string) {
  if (!Object.keys(edit).length) return;
  // D-172: the order's shipping fee is in dollars; a lira line takes it at its settlement's rate.
  const usd = lineCurrency(line) === 'SYP_NEW' ? edit.shippingFee : undefined;
  const plan = usd ? { ...edit, shippingFee: feeInLira(usd, line.settlement.newSypPerUsd ?? 0) } : edit;
  const next = lineAfterAmountEdit(line, plan);
  const { amountOverrides: _kept, shippingFeeEdited: _same, ...amounts } = next.data;
  // D-177: the order's new price replaces an amount typed on the settlement, so the line follows the rate again.
  await tx.settlementLine.update({ where: { id: line.id }, data: { ...amounts, ...(usd ? { shippingFeeUsd: usd, shippingFeeEdited: false } : {}) } });
  await recomputeSettlementTotals(tx, line.settlementId);
  await tx.settlementEvent.create({
    data: {
      settlementId: line.settlementId,
      companyId: line.companyId,
      lineId: line.id,
      action: 'amounts_edited',
      reason,
      details: { lineId: line.id, source: 'order_edit', changed: next.changed, before: next.before, after: next.after } as Prisma.InputJsonValue,
      actorId: user.id,
    },
  });
  await recordFinanceAudit(tx, user, {
    action: FINANCE_AUDIT_ACTIONS.SETTLEMENT_LINE_AMOUNTS_EDITED,
    resourceType: 'settlement_line',
    resourceId: line.id,
    companyId: line.companyId,
    reason,
    before: { ...next.before, settlementId: line.settlementId, settlementNumber: line.settlement.number },
    after: { ...next.after, changed: next.changed, settlementId: line.settlementId, settlementNumber: line.settlement.number },
  });
}

/** An order that was paid without a settlement line. Its lira shipping fee has no rate, and an old SYP row has no known currency. */
function currencyWithoutLine(codCurrency: string | undefined, feeChanged: boolean): OrderCurrency {
  const currency = storedCurrency(codCurrency);
  if (currency === 'USD' || (currency && !feeChanged)) return currency;
  throw new InvalidStateException(
    'This order was paid without a settlement, so the difference cannot be calculated. Add a custom line to the next settlement instead. / دُفع هذا الطلب بدون تسوية، لذلك لا يمكن حساب الفرق. أضف سطراً مخصصاً إلى التسوية القادمة بدلاً من ذلك.',
  );
}

async function storeCorrections(
  tx: Tx,
  user: AuthPrincipal,
  p: { sourceType: EditMoneySource; sourceId: string; companyId: string; orderNumber: string; reason: string },
  rows: CorrectionRow[],
  line: ActiveLine | null,
  currency: OrderCurrency,
) {
  await tx.orderEditCorrection.createMany({
    data: rows.map((r) => ({
      companyId: p.companyId,
      sourceType: p.sourceType,
      sourceId: p.sourceId,
      orderNumber: p.orderNumber,
      kind: r.kind,
      currency,
      oldValue: r.oldValue,
      newValue: r.newValue,
      difference: r.difference,
      correctsLineId: line?.id ?? null,
      reason: p.reason,
      createdBy: user.id,
    })),
  });
  for (const r of rows) {
    await recordFinanceAudit(tx, user, {
      action: r.kind === 'shipping_fee' ? FINANCE_AUDIT_ACTIONS.SHIPPING_FEE_ADJUSTED : FINANCE_AUDIT_ACTIONS.COD_ADJUSTED,
      resourceType: p.sourceType,
      resourceId: p.sourceId,
      companyId: p.companyId,
      reason: p.reason,
      before: { amount: r.oldValue.toFixed(2), settlementNumber: line?.settlement.number ?? null },
      after: { amount: r.newValue.toFixed(2), nextSettlement: r.difference.toFixed(2), kind: `order_edit_${r.kind}`, currency },
    });
  }
}

/**
 * A Draft that already carries a difference of this client's orders follows it; what is left goes on the
 * newest Draft. Without a Draft it waits for the next settlement. Returns the Draft that holds the order.
 */
async function addToOpenDraft(tx: Tx, user: AuthPrincipal, p: { companyId: string; sourceId: string }): Promise<string | null> {
  const drafts = await tx.$queryRaw<{ id: string; companyId: string; number: string }[]>`
    SELECT id, company_id AS "companyId", number FROM settlements
    WHERE company_id = ${p.companyId}::uuid AND status = 'draft'
    ORDER BY created_at DESC, id DESC FOR UPDATE`;
  if (!drafts.length) return null;
  for (const d of drafts) await syncOrderEditCorrections(tx, user, d, { followOnly: true });
  await syncOrderEditCorrections(tx, user, drafts[0]);
  const held = await tx.settlementLine.findFirst({
    where: { settlementId: { in: drafts.map((d) => d.id) }, correctionSourceId: p.sourceId, removedAt: null },
    orderBy: { updatedAt: 'desc' },
    select: { settlementId: true },
  });
  return drafts.find((d) => d.id === held?.settlementId)?.number ?? null;
}

/** The only place that saves the totals of a settlement (D-171: one set per currency). */
export async function recomputeSettlementTotals(tx: Tx, settlementId: string, rate: Partial<Pick<Settlement, 'newSypPerUsd'>> = {}) {
  const totals = settlementTotalsByCurrency(await tx.settlementLine.findMany({ where: { settlementId } }));
  await tx.settlement.update({ where: { id: settlementId }, data: { ...totals, ...rate } });
  return totals;
}

type WaitingRow = { source_id: string; kind: CorrectionKind; currency: OrderCurrency; waiting: Prisma.Decimal };

/**
 * Puts every waiting difference of the client on this Draft. Waiting = what the edits recorded minus what
 * lines that are not removed already carry, so a difference is never counted twice, and removing its line
 * or cancelling its settlement makes it wait again. A line an admin removed from THIS settlement is not
 * put back on it; it goes on the next one. `followOnly` changes lines already here and adds none.
 * D-177: a difference in lira opens the lira part of the Draft at the rate in use. Without a rate it waits, so it never
 * holds back the dollars. Returns how many lines were added or changed, and how many wait for a rate.
 */
export async function syncOrderEditCorrections(
  tx: Tx,
  user: AuthPrincipal,
  s: { id: string; companyId: string },
  opts: { followOnly?: boolean } = {},
): Promise<{ touched: number; withoutRate: number }> {
  // Two drafts of one client built at the same time must not both take the same difference.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`order-edit-corrections:${s.companyId}`}, 0))`;
  const rows = await tx.$queryRaw<WaitingRow[]>`
    WITH recorded AS (
      SELECT source_id, kind, currency, SUM(difference) AS amount FROM order_edit_corrections
      WHERE company_id = ${s.companyId}::uuid GROUP BY source_id, kind, currency
    ), carried AS (
      SELECT correction_source_id AS source_id, correction_kind AS kind, currency, SUM(correction_amount) AS amount
      FROM settlement_lines
      WHERE company_id = ${s.companyId}::uuid AND correction_source_id IS NOT NULL AND removed_at IS NULL
      GROUP BY 1, 2, 3
    )
    SELECT r.source_id, r.kind, r.currency, r.amount - COALESCE(c.amount, 0) AS waiting
    FROM recorded r LEFT JOIN carried c ON c.source_id = r.source_id AND c.kind = r.kind AND c.currency = r.currency
    WHERE r.amount - COALESCE(c.amount, 0) <> 0
    ORDER BY r.source_id, r.kind`;
  let touched = 0;
  let withoutRate = 0;
  let rate: Awaited<ReturnType<typeof rateOfDraft>> | undefined;
  for (const w of rows) {
    const waiting = roundMoney(w.waiting);
    const here = await tx.settlementLine.findMany({
      where: { settlementId: s.id, correctionSourceId: w.source_id, correctionKind: w.kind, currency: w.currency },
      orderBy: { createdAt: 'desc' },
    });
    const active = here.find((l) => !l.removedAt);
    if (!active && (here.length || opts.followOnly)) continue;
    if (!active && w.currency === 'SYP_NEW') {
      rate ??= await rateOfDraft(tx, s.id);
      if (!rate.now) {
        withoutRate += 1;
        continue;
      }
    }
    const latest = await tx.orderEditCorrection.findFirstOrThrow({
      where: { sourceId: w.source_id, kind: w.kind, currency: w.currency },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: { correctsLine: { select: { settlement: { select: { number: true } } } } },
    });
    const amount = active ? roundMoney(active.correctionAmount).plus(waiting) : waiting;
    const description = correctionDescription({
      orderNumber: latest.orderNumber,
      kind: w.kind,
      latestValue: latest.newValue,
      amount,
      settlementNumber: latest.correctsLine?.settlement.number ?? null,
      currency: w.currency,
    });
    if (active && amount.isZero()) {
      await tx.settlementLine.update({
        where: { id: active.id },
        data: { removedAt: new Date(), removedBy: user.id, removeReason: 'The order was edited back: no difference is left' },
      });
      await lineEvent(tx, user, s, 'line_removed', active.id, { description: active.description, automatic: true });
    } else {
      const a = lineAmounts({ adjustment: active ? active.adjustment.plus(waiting) : amount });
      if (active) {
        await tx.settlementLine.update({
          where: { id: active.id },
          data: { adjustment: a.adjustment, net: a.net, correctionAmount: amount, description },
        });
        await lineEvent(tx, user, s, 'line_refreshed', active.id, { before: active.adjustment.toFixed(2), after: a.adjustment.toFixed(2), automatic: true });
      } else {
        const line = await tx.settlementLine.create({
          data: {
            settlementId: s.id,
            companyId: s.companyId,
            lineType: latest.correctsLineId ? 'correction' : 'custom',
            currency: w.currency,
            description,
            adjustment: a.adjustment,
            net: a.net,
            reason: `${AUTO_REASON}: ${latest.reason}`,
            correctsLineId: latest.correctsLineId,
            correctionSourceId: w.source_id,
            correctionKind: w.kind,
            correctionAmount: amount,
            createdBy: user.id,
          },
        });
        await lineEvent(tx, user, s, 'correction_line_added', line.id, { amount: a.adjustment.toFixed(2), currency: w.currency, automatic: true });
      }
    }
    touched += 1;
  }
  // The first lira on a draft gives it a rate, as an order would. A draft that has one keeps it: its other lines were counted with it.
  if (touched) await recomputeSettlementTotals(tx, s.id, rate?.now && !rate.saved ? { newSypPerUsd: rate.now } : {});
  return { touched, withoutRate };
}

async function rateOfDraft(tx: Tx, id: string) {
  const s = await tx.settlement.findUniqueOrThrow({ where: { id }, select: { ownSypPerUsd: true, newSypPerUsd: true, rateFixedAt: true } });
  return { saved: s.newSypPerUsd, now: rateInUse(s, s.ownSypPerUsd ? null : await activeNewSypPerUsd(tx)).newSypPerUsd };
}

async function lineEvent(tx: Tx, user: AuthPrincipal, s: { id: string; companyId: string }, action: string, lineId: string, details: Record<string, unknown>) {
  await tx.settlementEvent.create({
    data: {
      settlementId: s.id,
      companyId: s.companyId,
      lineId,
      action,
      reason: AUTO_REASON,
      details: { lineId, ...details } as Prisma.InputJsonValue,
      actorId: user.id,
    },
  });
}

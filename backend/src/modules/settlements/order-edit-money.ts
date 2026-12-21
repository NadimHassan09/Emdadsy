/**
 * D-151 (owner 2026-12-20): the one place that applies the money of a staff order edit, inside the
 * caller's transaction. Which path is taken depends only on where the order's money already is:
 *   - on no settlement, or on a Draft: the COD record gets an audited correction of the difference and the
 *     draft line follows at once;
 *   - on an Issued settlement (not paid yet): the same, and that settlement's line and totals follow;
 *   - on a Settled settlement: the COD record and the settlement never change. The difference is stored and
 *     added to the client's next settlement (`syncOrderEditCorrections`).
 * The order row itself is written by the caller.
 */
import { CodRecordStatus, Prisma, SettlementLine } from '@prisma/client';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { FINANCE_AUDIT_ACTIONS, recordFinanceAudit } from '../../common/finance/finance-audit';
import { MoneyInput, roundMoney } from '../../common/money/money';
import { AmountEditPlan, codFeePercentOf, lineAfterAmountEdit, readAmountOverrides } from './settlement-amounts';
import { lineAmounts, settlementTotals } from './settlement-rules';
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

type ActiveLine = SettlementLine & { settlement: { id: string; number: string; status: 'draft' | 'issued' | 'settled' | 'cancelled' } };

async function activeLineOf(tx: Tx, sourceType: EditMoneySource, sourceId: string): Promise<ActiveLine | null> {
  return (await tx.settlementLine.findFirst({
    where: { sourceType, sourceId, removedAt: null },
    include: { settlement: { select: { id: true, number: true, status: true } } },
  })) as ActiveLine | null;
}

/**
 * Locks the settlement the order is on before the order row, in the same order as settling does
 * (settlement, then order), so an edit and a payment of the same settlement wait for each other.
 */
export async function lockSettlementOfOrder(tx: Tx, sourceType: EditMoneySource, sourceId: string): Promise<void> {
  await tx.$queryRaw`
    SELECT s.id FROM settlements s
    WHERE s.id IN (SELECT l.settlement_id FROM settlement_lines l
                   WHERE l.source_type = ${sourceType} AND l.source_id = ${sourceId}::uuid AND l.removed_at IS NULL)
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
  const state: EditMoneyState = line ? (line.settlement.status as EditMoneyState) : paid ? 'settled' : 'none';
  const pct = line && readAmountOverrides(line.amountOverrides).codFee === undefined ? codFeePercentOf(line.ruleSnapshot) : null;
  return { state, settlementNumber: line?.settlement.number ?? null, codFeePercent: pct?.toString() ?? null };
}

export type OrderEditMoneyResult = {
  state: EditMoneyState;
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
  const state: EditMoneyState = line ? (line.settlement.status as EditMoneyState) : codPaid ? 'settled' : 'none';
  const result: OrderEditMoneyResult = {
    state,
    settlementNumber: line?.settlement.number ?? null,
    nextSettlementAmount: null,
    draftNumber: null,
  };
  if (codDelta.isZero() && feeDelta.isZero()) return result;

  if (state === 'settled') {
    const earlier = await tx.orderEditCorrection.findMany({ where: { sourceId: p.sourceId }, select: { kind: true, difference: true } });
    const now = effectiveAmounts(
      line
        ? { cod: line.codAmount, codFee: line.codFee, shippingFee: line.shippingFee }
        : // Paid before settlements existed: only its COD is known.
          { cod: codCurrent ?? 0, codFee: 0, shippingFee: p.shippingFee?.before ?? 0 },
      line ? earlier : earlier.filter((c) => c.kind !== 'shipping_fee'),
    );
    const overridden = line ? readAmountOverrides(line.amountOverrides).codFee !== undefined : true;
    const rows = planCorrections(
      now,
      {
        ...(codDelta.isZero() ? {} : { cod: movedCod(now.cod, codDelta) }),
        ...(feeDelta.isZero() ? {} : { shippingFee: movedCod(now.shippingFee, feeDelta) }),
      },
      line && !overridden ? codFeePercentOf(line.ruleSnapshot) : null,
    );
    if (rows.length) {
      await storeCorrections(tx, user, p, rows, line);
      result.nextSettlementAmount = rows.reduce((t, r) => t.plus(r.difference), new Prisma.Decimal(0)).toFixed(2);
      result.draftNumber = await addToOpenDraft(tx, user, p);
    }
    return result;
  }

  // Not paid yet: the COD record is corrected by the difference (never rewritten).
  let codAfter: Prisma.Decimal | null = null;
  if (cod && codCurrent && !codDelta.isZero() && (cod.status === CodRecordStatus.pending || cod.status === CodRecordStatus.available)) {
    codAfter = movedCod(codCurrent, codDelta);
    const diff = codAfter.minus(codCurrent);
    if (!diff.isZero()) {
      await tx.codAdjustment.create({ data: { codRecordId: cod.id, amount: diff, reason: p.reason, createdBy: user.id } });
    }
  }
  if (p.sourceType === 'oms_order' && !codDelta.isZero()) {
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
  if (line && (state === 'draft' || state === 'issued')) {
    const plan: AmountEditPlan = {};
    if (codAfter && line.codRecordId && !codAfter.equals(line.codAmount)) plan.codAmount = codAfter;
    if (p.shippingFee && !feeDelta.isZero()) plan.shippingFee = roundMoney(p.shippingFee.after);
    if (Object.keys(plan).length) await followOnLine(tx, user, line, plan, p.reason);
  }
  return result;
}

/** A Draft or Issued line takes the order's new amounts, with a settlement event and the new totals. */
async function followOnLine(tx: Tx, user: AuthPrincipal, line: ActiveLine, plan: AmountEditPlan, reason: string) {
  const next = lineAfterAmountEdit(line, plan);
  const { amountOverrides: _kept, shippingFeeEdited: _same, ...amounts } = next.data;
  await tx.settlementLine.update({ where: { id: line.id }, data: amounts });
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

async function storeCorrections(
  tx: Tx,
  user: AuthPrincipal,
  p: { sourceType: EditMoneySource; sourceId: string; companyId: string; orderNumber: string; reason: string },
  rows: CorrectionRow[],
  line: ActiveLine | null,
) {
  await tx.orderEditCorrection.createMany({
    data: rows.map((r) => ({
      companyId: p.companyId,
      sourceType: p.sourceType,
      sourceId: p.sourceId,
      orderNumber: p.orderNumber,
      kind: r.kind,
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
      after: { amount: r.newValue.toFixed(2), nextSettlement: r.difference.toFixed(2), kind: `order_edit_${r.kind}` },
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

export async function recomputeSettlementTotals(tx: Tx, settlementId: string) {
  const totals = settlementTotals(await tx.settlementLine.findMany({ where: { settlementId } }));
  await tx.settlement.update({ where: { id: settlementId }, data: totals });
  return totals;
}

type WaitingRow = { source_id: string; kind: CorrectionKind; waiting: Prisma.Decimal };

/**
 * Puts every waiting difference of the client on this Draft. Waiting = what the edits recorded minus what
 * lines that are not removed already carry, so a difference is never counted twice, and removing its line
 * or cancelling its settlement makes it wait again. A line an admin removed from THIS settlement is not
 * put back on it; it goes on the next one. `followOnly` changes lines already here and adds none. Returns how many lines were added or changed.
 */
export async function syncOrderEditCorrections(
  tx: Tx,
  user: AuthPrincipal,
  s: { id: string; companyId: string },
  opts: { followOnly?: boolean } = {},
): Promise<number> {
  // Two drafts of one client built at the same time must not both take the same difference.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`order-edit-corrections:${s.companyId}`}, 0))`;
  const rows = await tx.$queryRaw<WaitingRow[]>`
    WITH recorded AS (
      SELECT source_id, kind, SUM(difference) AS amount FROM order_edit_corrections
      WHERE company_id = ${s.companyId}::uuid GROUP BY source_id, kind
    ), carried AS (
      SELECT correction_source_id AS source_id, correction_kind AS kind, SUM(correction_amount) AS amount
      FROM settlement_lines
      WHERE company_id = ${s.companyId}::uuid AND correction_source_id IS NOT NULL AND removed_at IS NULL
      GROUP BY 1, 2
    )
    SELECT r.source_id, r.kind, r.amount - COALESCE(c.amount, 0) AS waiting
    FROM recorded r LEFT JOIN carried c ON c.source_id = r.source_id AND c.kind = r.kind
    WHERE r.amount - COALESCE(c.amount, 0) <> 0
    ORDER BY r.source_id, r.kind`;
  let touched = 0;
  for (const w of rows) {
    const waiting = roundMoney(w.waiting);
    const here = await tx.settlementLine.findMany({
      where: { settlementId: s.id, correctionSourceId: w.source_id, correctionKind: w.kind },
      orderBy: { createdAt: 'desc' },
    });
    const active = here.find((l) => !l.removedAt);
    if (!active && (here.length || opts.followOnly)) continue;
    const latest = await tx.orderEditCorrection.findFirstOrThrow({
      where: { sourceId: w.source_id, kind: w.kind },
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
        await lineEvent(tx, user, s, 'correction_line_added', line.id, { amount: a.adjustment.toFixed(2), automatic: true });
      }
    }
    touched += 1;
  }
  if (touched) await recomputeSettlementTotals(tx, s.id);
  return touched;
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

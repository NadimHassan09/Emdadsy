/**
 * D-143 (owner 2026-12-17): an admin edits every money amount of a settlement line on a Draft or
 * Issued settlement, with a reason. The pure rules (no database):
 *  - which amounts each line type has (`editableAmountFields`);
 *  - how an edit is checked (`planAmountEdit`): only the fields that change are kept;
 *  - the line after the edit (`lineAfterAmountEdit`): net = COD - (fulfillment + shipping + COD fee +
 *    subscription) + adjustment (FIN-0097); the carrier cost is internal and never part of net;
 *  - how a refresh keeps the edited amounts (`itemAmountsWithOverrides`).
 *
 * Where each edit lives:
 *  - COD: on the COD record (an audited correction of the difference) and the order, so the source
 *    already has the new amount; no override.
 *  - shipping fee: on the order, as FIN-0214 (`shippingFeeEdited` keeps it on the line).
 *  - fulfillment fee, COD fee, subscription fee, carrier cost: `settlement_lines.amount_overrides`.
 *  - custom and correction adjustment: on the line itself (they have no source).
 * D-176: on a lira line every typed amount is whole lira of that settlement alone, the shipping fee too; only the COD
 * still goes to its source. The carrier cost stays in dollars. `calculated` takes a typed amount away again.
 */
import { BadRequestException } from '@nestjs/common';
import { Prisma, SettlementLineType } from '@prisma/client';

import { MoneyInput, roundMoney, toDecimal } from '../../common/money/money';
import { codFeeInLira } from '../../common/money/order-currency';
import { assertWholeLiraAmount } from '../../common/money/request-currency';
import { isLateCodLine } from './late-cod';
import { lineCurrency } from './settlement-parts';
import { lineAmounts } from './settlement-rules';

export const AMOUNT_FIELDS = ['codAmount', 'codFee', 'fulfillmentFee', 'shippingFee', 'carrierCost', 'subscriptionFee', 'adjustment'] as const;
export type AmountField = (typeof AMOUNT_FIELDS)[number];

/** Stored in `amount_overrides` and applied over the source on every refresh. */
export const OVERRIDE_FIELDS = ['fulfillmentFee', 'codFee', 'subscriptionFee', 'carrierCost'] as const;
export type OverrideField = (typeof OVERRIDE_FIELDS)[number];
export type AmountOverrides = Partial<Record<OverrideField, string>>;

/** D-176: the typed amounts of a lira line that can go back to the calculated price. */
export const CALCULATED_FIELDS = ['shippingFee', ...OVERRIDE_FIELDS] as const;
export type CalculatedField = (typeof CALCULATED_FIELDS)[number];
/** What was typed on a line, as a refresh reads it. */
export type TypedAmounts = { shippingFee: Prisma.Decimal; shippingFeeEdited: boolean; amountOverrides: Prisma.JsonValue | null };

export const AMOUNT_LABEL: Record<AmountField, string> = {
  codAmount: 'COD',
  codFee: 'COD fee',
  fulfillmentFee: 'Fulfillment fee',
  shippingFee: 'Shipping fee',
  carrierCost: 'Carrier cost',
  subscriptionFee: 'Subscription fee',
  adjustment: 'Amount',
};

const FIELDS_BY_TYPE: Record<SettlementLineType, AmountField[]> = {
  oms_order: ['codAmount', 'codFee', 'fulfillmentFee', 'shippingFee', 'carrierCost'],
  outbound_order: ['fulfillmentFee', 'shippingFee', 'carrierCost'],
  inbound_order: ['fulfillmentFee'],
  subscription_cycle: ['subscriptionFee'],
  custom: ['adjustment'],
  correction: ['adjustment'],
};

/** The amounts an admin may edit on a line of this type (COD only when the line settles a COD). */
export function editableAmountFields(line: { lineType: SettlementLineType; codRecordId: string | null }): AmountField[] {
  if (isLateCodLine(line)) return ['codAmount', 'codFee'];
  const fields = FIELDS_BY_TYPE[line.lineType] ?? [];
  return line.lineType === 'oms_order' && !line.codRecordId ? fields.filter((f) => f !== 'codAmount') : [...fields];
}

const UNSIGNED = /^\d+(\.\d{1,2})?$/;
const SIGNED = /^-?\d+(\.\d{1,2})?$/;

/** The stored overrides, keeping only clean amounts of the known fields. */
export function readAmountOverrides(json: unknown): AmountOverrides {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return {};
  const out: AmountOverrides = {};
  for (const f of OVERRIDE_FIELDS) {
    const v = (json as Record<string, unknown>)[f];
    if (typeof v === 'string' && UNSIGNED.test(v)) out[f] = v;
  }
  return out;
}

export type EditableLine = {
  lineType: SettlementLineType;
  currency: string;
  codRecordId: string | null;
  codAmount: Prisma.Decimal;
  fulfillmentFee: Prisma.Decimal;
  shippingFee: Prisma.Decimal;
  codFee: Prisma.Decimal;
  subscriptionFee: Prisma.Decimal;
  adjustment: Prisma.Decimal;
  carrierCost: Prisma.Decimal | null;
  shippingFeeEdited: boolean;
  amountOverrides: Prisma.JsonValue | null;
  ruleSnapshot: Prisma.JsonValue | null;
};

export type AmountEditInput = Partial<Record<AmountField, string | number | null>>;
export type AmountEditPlan = Partial<Record<AmountField, Prisma.Decimal>>;

/**
 * Checks an edit against the line: every given field must belong to the line type and be a clean
 * amount (0 or more, at most 2 decimals, whole on a lira line; the adjustment is signed and never 0). Blank fields are
 * ignored. Only the fields whose value changes are returned; nothing changed is refused.
 */
export function planAmountEdit(line: EditableLine, input: AmountEditInput): AmountEditPlan {
  const allowed = editableAmountFields(line);
  const plan: AmountEditPlan = {};
  for (const field of AMOUNT_FIELDS) {
    const raw = input[field];
    if (raw === undefined || raw === null || String(raw).trim() === '') continue;
    if (!allowed.includes(field)) {
      throw new BadRequestException(`${AMOUNT_LABEL[field]} cannot be edited on this line.`);
    }
    const text = String(raw).trim();
    if (field === 'adjustment') {
      if (!SIGNED.test(text)) throw new BadRequestException('Enter an amount like 12.50 or -12.50 (at most 2 decimals).');
      if (toDecimal(text).isZero()) throw new BadRequestException('The amount cannot be 0.');
    } else if (!UNSIGNED.test(text)) {
      throw new BadRequestException(`Enter the ${AMOUNT_LABEL[field].toLowerCase()} like 3.50 (0 or more, at most 2 decimals).`);
    }
    if (field !== 'carrierCost') assertWholeLiraAmount(lineCurrency(line), field, Number(text));
    const value = roundMoney(text);
    const current = line[field];
    if (current != null && roundMoney(current).equals(value)) continue;
    plan[field] = value;
  }
  if (!Object.keys(plan).length) throw new BadRequestException('Nothing changed: enter a new amount.');
  return plan;
}

/** The COD % fixed in the line's fee snapshot (D-030 (3)), if any. */
export function codFeePercentOf(ruleSnapshot: Prisma.JsonValue | null): Prisma.Decimal | null {
  const snap = ruleSnapshot && typeof ruleSnapshot === 'object' && !Array.isArray(ruleSnapshot) ? (ruleSnapshot as Record<string, unknown>) : null;
  const fee = snap?.feeSnapshot && typeof snap.feeSnapshot === 'object' ? (snap.feeSnapshot as Record<string, unknown>) : null;
  const pct = fee?.codFeePercent;
  if (pct === undefined || pct === null || !/^\d+(\.\d+)?$/.test(String(pct))) return null;
  return toDecimal(String(pct));
}

const money = (d: Prisma.Decimal | null) => (d == null ? null : d.toFixed(2));

/** Was this amount of the line typed by hand? */
export function isTyped(line: TypedAmounts, field: CalculatedField): boolean {
  return field === 'shippingFee' ? line.shippingFeeEdited : readAmountOverrides(line.amountOverrides)[field] !== undefined;
}

/** D-176: the line's typed amounts without the ones that go back to the calculated price. */
export function withoutTyped<T extends TypedAmounts>(line: T, fields: readonly CalculatedField[]): T {
  const overrides = readAmountOverrides(line.amountOverrides);
  for (const f of fields) if (f !== 'shippingFee') delete overrides[f];
  return {
    ...line,
    shippingFeeEdited: line.shippingFeeEdited && !fields.includes('shippingFee'),
    amountOverrides: Object.keys(overrides).length ? overrides : null,
  };
}

/** The line's amounts after the edit, its new overrides, and the before/after for the history. */
export function lineAfterAmountEdit(line: EditableLine, plan: AmountEditPlan) {
  const overrides = readAmountOverrides(line.amountOverrides);
  for (const f of OVERRIDE_FIELDS) {
    const v = plan[f];
    if (v !== undefined) overrides[f] = v.toFixed(2);
  }
  const codAmount = plan.codAmount ?? line.codAmount;
  let codFee = plan.codFee ?? line.codFee;
  // The source's COD fee is the current COD x the fixed COD %; it follows a new COD unless edited.
  if (plan.codAmount !== undefined && plan.codFee === undefined && overrides.codFee === undefined) {
    const pct = codFeePercentOf(line.ruleSnapshot);
    if (pct) codFee = lineCurrency(line) === 'SYP_NEW' ? codFeeInLira(codAmount, pct) : roundMoney(codAmount.mul(pct).div(100));
  }
  const a = lineAmounts({
    codAmount,
    fulfillmentFee: plan.fulfillmentFee ?? line.fulfillmentFee,
    shippingFee: plan.shippingFee ?? line.shippingFee,
    codFee,
    subscriptionFee: plan.subscriptionFee ?? line.subscriptionFee,
    adjustment: plan.adjustment ?? line.adjustment,
  });
  const carrierCost = plan.carrierCost ?? (line.carrierCost == null ? null : roundMoney(line.carrierCost));
  const snapshot = (v: { codAmount: Prisma.Decimal; fulfillmentFee: Prisma.Decimal; shippingFee: Prisma.Decimal; codFee: Prisma.Decimal; subscriptionFee: Prisma.Decimal; adjustment: Prisma.Decimal; net: Prisma.Decimal }, carrier: Prisma.Decimal | null) => ({
    codAmount: v.codAmount.toFixed(2),
    fulfillmentFee: v.fulfillmentFee.toFixed(2),
    shippingFee: v.shippingFee.toFixed(2),
    codFee: v.codFee.toFixed(2),
    subscriptionFee: v.subscriptionFee.toFixed(2),
    adjustment: v.adjustment.toFixed(2),
    carrierCost: money(carrier),
    net: v.net.toFixed(2),
  });
  const before = snapshot(lineAmounts(line), line.carrierCost);
  return {
    data: {
      codAmount: a.codAmount,
      fulfillmentFee: a.fulfillmentFee,
      shippingFee: a.shippingFee,
      codFee: a.codFee,
      subscriptionFee: a.subscriptionFee,
      adjustment: a.adjustment,
      carrierCost,
      net: a.net,
      shippingFeeEdited: line.shippingFeeEdited || plan.shippingFee !== undefined,
      amountOverrides: Object.keys(overrides).length ? overrides : null,
    },
    before,
    after: snapshot(a, carrierCost),
    changed: AMOUNT_FIELDS.filter((f) => plan[f] !== undefined),
  };
}

type ItemAmounts = {
  codAmount?: MoneyInput | null;
  fulfillmentFee?: MoneyInput | null;
  shippingFee?: MoneyInput | null;
  codFee?: MoneyInput | null;
  subscriptionFee?: MoneyInput | null;
  carrierCost?: MoneyInput | null;
};

/**
 * FIN-0104 + D-143: the amounts a sourced line takes from its source on a refresh. An edited shipping
 * fee (FIN-0214) and every override win over the source; the rest follows the source.
 */
export function itemAmountsWithOverrides(
  item: ItemAmounts,
  keep?: TypedAmounts | null,
) {
  const o = readAmountOverrides(keep?.amountOverrides);
  return {
    codAmount: item.codAmount,
    fulfillmentFee: o.fulfillmentFee ?? item.fulfillmentFee,
    shippingFee: keep?.shippingFeeEdited ? keep.shippingFee : item.shippingFee,
    codFee: o.codFee ?? item.codFee,
    subscriptionFee: o.subscriptionFee ?? item.subscriptionFee,
    carrierCost: o.carrierCost ?? item.carrierCost,
  };
}

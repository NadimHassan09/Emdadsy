/**
 * D-151 (owner 2026-12-20): staff edit any order in any status. The pure money rules (no database) for an
 * order that was already paid to the client in a Settled settlement: that settlement never changes, and
 * the difference goes to the client's next settlement.
 *
 * Signs are the client's view, as every settlement adjustment: + = Emdad owes the client.
 *   COD 29 paid, correct 20        -> cod -9
 *   then corrected again to 25     -> cod +5 (total -4; nothing is counted twice)
 *   shipping fee 3 paid, correct 5 -> shipping_fee -2
 * The percentage COD fee follows the corrected COD and is shown as its own amount.
 * D-177: every amount is in the currency of the order. In lira the COD fee is whole, and a new shipping fee is given
 * as lira at the rate of the settlement that charged it, so 350 charged and $4.00 at 140 -> -210.
 */
import { Prisma } from '@prisma/client';

import { MoneyInput, roundMoney, toDecimal } from '../../common/money/money';
import { codFeeInLira, type OrderCurrency } from '../../common/money/order-currency';

export type CorrectionKind = 'cod' | 'cod_fee' | 'shipping_fee';
export const CORRECTION_KINDS: readonly CorrectionKind[] = ['cod', 'cod_fee', 'shipping_fee'];

export type CorrectionRow = {
  kind: CorrectionKind;
  oldValue: Prisma.Decimal;
  newValue: Prisma.Decimal;
  difference: Prisma.Decimal;
};

/** What the client was paid or charged, with every earlier correction of the same order applied. */
export type EffectiveAmounts = { cod: Prisma.Decimal; codFee: Prisma.Decimal; shippingFee: Prisma.Decimal };

/** A charge (fee) lowers what the client gets, so its difference has the opposite sign. */
const signed = (kind: CorrectionKind, diff: Prisma.Decimal) => (kind === 'cod' ? diff : diff.negated());

export function effectiveAmounts(
  settled: { cod: MoneyInput; codFee: MoneyInput; shippingFee: MoneyInput },
  earlier: Array<{ kind: string; difference: MoneyInput }>,
): EffectiveAmounts {
  const sum = (kind: CorrectionKind) =>
    signed(
      kind,
      earlier.filter((c) => c.kind === kind).reduce((t, c) => t.plus(toDecimal(c.difference)), new Prisma.Decimal(0)),
    );
  return {
    cod: roundMoney(settled.cod).plus(sum('cod')),
    codFee: roundMoney(settled.codFee).plus(sum('cod_fee')),
    shippingFee: roundMoney(settled.shippingFee).plus(sum('shipping_fee')),
  };
}

/** The COD after an edit moved the order's COD by `delta`; never below 0. */
export function movedCod(current: MoneyInput, delta: MoneyInput): Prisma.Decimal {
  const next = roundMoney(toDecimal(current).plus(toDecimal(delta)));
  return next.isNegative() ? new Prisma.Decimal(0) : next;
}

/**
 * The corrections one edit adds. `codFeePercent` is the percentage fixed on the settled line; null when
 * the fee does not follow the COD (no percentage, or the fee was typed by an admin on the settlement).
 */
export function planCorrections(
  now: EffectiveAmounts,
  next: { cod?: Prisma.Decimal; shippingFee?: Prisma.Decimal },
  codFeePercent: Prisma.Decimal | null,
  currency: OrderCurrency = 'USD',
): CorrectionRow[] {
  const rows: CorrectionRow[] = [];
  const add = (kind: CorrectionKind, oldValue: Prisma.Decimal, newValue: Prisma.Decimal) => {
    const diff = newValue.minus(oldValue);
    if (!diff.isZero()) rows.push({ kind, oldValue, newValue, difference: signed(kind, diff) });
  };
  if (next.cod) {
    const cod = roundMoney(next.cod);
    add('cod', now.cod, cod);
    if (codFeePercent) add('cod_fee', now.codFee, currency === 'SYP_NEW' ? codFeeInLira(cod, codFeePercent) : roundMoney(cod.mul(codFeePercent).div(100)));
  }
  if (next.shippingFee) add('shipping_fee', now.shippingFee, roundMoney(next.shippingFee));
  return rows;
}

const LABEL: Record<CorrectionKind, string> = { cod: 'COD', cod_fee: 'COD fee', shipping_fee: 'Shipping fee' };

/**
 * The text of the settlement line that carries the part still waiting: the value it starts from is the
 * one already covered by earlier settlements, so "29.00 -> 20.00" always matches the line's amount.
 */
export function correctionDescription(p: {
  orderNumber: string;
  kind: CorrectionKind;
  latestValue: MoneyInput;
  amount: MoneyInput;
  settlementNumber: string | null;
  currency?: OrderCurrency;
}): string {
  const to = roundMoney(p.latestValue);
  const from = to.minus(signed(p.kind, roundMoney(p.amount)));
  const where = p.settlementNumber ? ` after ${p.settlementNumber}` : '';
  const change = p.currency === 'SYP_NEW' ? `${from.toFixed(0)} -> ${to.toFixed(0)} SYP` : `${from.toFixed(2)} -> ${to.toFixed(2)}`;
  return `Order ${p.orderNumber} edited${where}: ${LABEL[p.kind]} ${change}`;
}

import { applyDecorators, BadRequestException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';

import { activeNewSypPerUsd, canSeeDollars, currentOrderCurrency } from './money-settings';
import { toDecimal } from './money';
import { isWholeLira, parseOrderCurrency, storedCurrency, type OrderCurrency } from './order-currency';

type Tx = Parameters<typeof currentOrderCurrency>[0];

const CHANGED: Record<OrderCurrency, string> = {
  SYP_NEW: 'Orders are now in Syrian lira (SYP). Check the amounts and send again. / الطلبات الآن بالليرة السورية. راجع المبالغ وأرسل من جديد.',
  USD: 'Orders are now in US dollars (USD). Check the amounts and send again. / الطلبات الآن بالدولار. راجع المبالغ وأرسل من جديد.',
};

/** The currency field of a request. The service compares it with the switch, inside the transaction. */
export function IsOrderCurrencyCode(): PropertyDecorator {
  return applyDecorators(
    Transform(({ value }) => (typeof value === 'string' && value.trim() === '' ? undefined : value)),
    IsOptional(),
    IsString(),
    MaxLength(16),
  );
}

/**
 * D-162: the sender must have typed the prices in the currency of the switch, because 45 dollars must never be saved
 * as 45 lira. In dollars an empty currency passes, as before; in lira it does not: it comes from a form or a program
 * that does not know about the lira.
 */
export function assertRequestCurrency(given: unknown, current: OrderCurrency): OrderCurrency {
  const empty = given === undefined || given === null || (typeof given === 'string' && given.trim() === '');
  if (empty ? current === 'USD' : parseOrderCurrency(given) === current) return current;
  throw new BadRequestException({ code: 'ORDER_CURRENCY_CHANGED', message: CHANGED[current] });
}

/** What a new online order is saved with. Call it inside the transaction that creates the order, once. */
export async function newOrderMoney(tx: Tx, given: unknown): Promise<{ currency: OrderCurrency; feeEstimateRate: Prisma.Decimal | null }> {
  const currency = assertRequestCurrency(given, await currentOrderCurrency(tx));
  return { currency, feeEstimateRate: await estimateRate(tx, currency) };
}

/** The rate of the moment, kept on a lira order for its estimate only. Empty for dollars, and when there is no rate. */
export async function estimateRate(tx: Tx, currency: OrderCurrency | null): Promise<Prisma.Decimal | null> {
  return currency === 'SYP_NEW' ? activeNewSypPerUsd(tx) : null;
}

/** D-163: a saved order keeps its currency. A request may repeat it; a request that names another one is refused. */
export function assertSameCurrency(given: unknown, stored: string | null | undefined): void {
  if (given === undefined || given === null || (typeof given === 'string' && given.trim() === '')) return;
  const own = storedCurrency(stored);
  if (own === null ? String(given).trim().toUpperCase() === stored?.trim().toUpperCase() : parseOrderCurrency(given) === own) return;
  throw new BadRequestException({
    code: 'ORDER_CURRENCY_FIXED',
    message: 'The currency of an order never changes. / عملة الطلب لا تتغيّر.',
  });
}

const refuseFraction = (field: string, message: string): never => {
  throw new BadRequestException({ code: 'WHOLE_LIRA', message, fields: { [field]: message } });
};

/** A typed lira amount is a whole number. */
export function assertWholeLiraAmount(currency: OrderCurrency | null, field: string, amount: number | null | undefined): void {
  if (currency !== 'SYP_NEW' || amount == null || isWholeLira(amount)) return;
  refuseFraction(field, 'Amounts in lira are whole numbers. / المبالغ بالليرة أرقام صحيحة بدون كسور.');
}

/**
 * Lira prices are whole numbers, and so is the total of every line (0.333 kg at 1,500 is not), because a carrier
 * collects whole lira only. The answer names the line and the field. Dollars keep their decimals.
 */
export function assertWholeLiraLines(
  currency: OrderCurrency | null,
  lines: ReadonlyArray<{ unitPrice?: number | null; discountAmount?: number | null; requestedQuantity?: number }>,
): void {
  if (currency !== 'SYP_NEW') return;
  lines.forEach((line, i) => {
    for (const field of ['unitPrice', 'discountAmount'] as const) {
      const amount = line[field];
      if (amount == null || isWholeLira(amount)) continue;
      refuseFraction(`lines.${i}.${field}`, `Line ${i + 1}: amounts in lira are whole numbers. / السطر ${i + 1}: المبالغ بالليرة أرقام صحيحة بدون كسور.`);
    }
    if (line.unitPrice == null || line.requestedQuantity == null) return;
    const total = toDecimal(line.unitPrice).times(line.requestedQuantity);
    if (isWholeLira(total)) return;
    refuseFraction(
      `lines.${i}.unitPrice`,
      `Line ${i + 1}: quantity x price is ${total.toString()}, and lira has no fractions. Change the price or the quantity. / السطر ${i + 1}: الكمية × السعر = ${total.toString()}، والليرة بدون كسور. غيّر السعر أو الكمية.`,
    );
  });
}

/** D-160 point 5: the shipping price of a lira order is in dollars, and only a super admin sees or sets it. */
export function assertMaySetDollarFee(currency: OrderCurrency | null, user: { role?: string | null }): void {
  if (currency !== 'SYP_NEW' || canSeeDollars(user)) return;
  throw new ForbiddenException({
    code: 'DOLLAR_PRICE_FORBIDDEN',
    message: 'Only a super admin can change this price. / يستطيع مدير النظام فقط تغيير هذا السعر.',
  });
}

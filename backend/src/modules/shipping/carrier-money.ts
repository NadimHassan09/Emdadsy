import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import { isSyrianPound } from '../../common/money/currency';
import { isWholeLira, storedCurrency } from '../../common/money/order-currency';
import { dollarsOnlyCourier } from './carrier-constraints';
import { DELIVERY_JOUD_CODE } from './shipping.constants';

/**
 * D-161: may this carrier collect new lira from a customer? `allowed` is the super admin's own answer
 * (`shipping_providers.lira_cod_allowed`); null means the built-in one: yes, except Joud's direct connection, whose
 * request has an amount and no currency, so nobody can say what its driver would collect.
 */
export function mayCollectLira(providerCode: string, allowed: boolean | null): boolean {
  return allowed ?? providerCode !== DELIVERY_JOUD_CODE;
}

export type CodRefusal = {
  ok: false;
  code: 'CARRIER_NOT_FOR_LIRA' | 'COURIER_DOLLARS_ONLY' | 'WHOLE_LIRA_ONLY' | 'UNKNOWN_CURRENCY';
  reason: { ar: string; en: string };
};
export type WireCod = { ok: true; amount: number; currency: 'USD' | 'SYP'; newPound: boolean } | CodRefusal;

const REASON: Record<CodRefusal['code'], (courier: string) => CodRefusal['reason']> = {
  CARRIER_NOT_FOR_LIRA: () => ({
    en: 'This carrier may not collect lira. Choose another carrier for this order.',
    ar: 'لا يمكن لهذا الناقل تحصيل الليرة. اختر ناقلاً آخر لهذا الطلب.',
  }),
  COURIER_DOLLARS_ONLY: (courier) => ({
    en: `${courier} collects dollars only. Choose another carrier for this lira order.`,
    ar: 'هذا الناقل يحصّل بالدولار فقط. اختر ناقلاً آخر لهذا الطلب بالليرة.',
  }),
  WHOLE_LIRA_ONLY: () => ({
    en: 'A COD in lira must be a whole number. Correct the amount on the order.',
    ar: 'يجب أن يكون مبلغ التحصيل بالليرة عدداً صحيحاً. صحّح المبلغ في الطلب.',
  }),
  UNKNOWN_CURRENCY: () => ({
    en: 'This order was saved before the change to the new lira, so its amount is not sent to a carrier. Ask a super admin.',
    ar: 'حُفظ هذا الطلب قبل الانتقال إلى الليرة الجديدة، لذلك لا يُرسل مبلغه إلى الناقل. راجع المشرف العام.',
  }),
};
const refuse = (code: CodRefusal['code'], courier = ''): CodRefusal => ({ ok: false, code, reason: REASON[code](courier) });

/**
 * D-168: the only place that decides what a carrier is told to collect. The lira COD goes out exactly as saved and as
 * new lira for every carrier; it is never turned into dollars or into another pound. Nothing to collect is 0 USD, the
 * prepaid request every carrier accepts.
 */
export function codForCarrier(p: {
  providerCode: string;
  courierName?: string | null;
  codAmount: Prisma.Decimal | number | null | undefined;
  orderCurrency: string | null | undefined;
  /** `shipping_providers.lira_cod_allowed`; null is the built-in answer. */
  liraAllowed: boolean | null;
}): WireCod {
  const amount = Number(p.codAmount ?? 0);
  if (!(amount > 0)) return { ok: true, amount: 0, currency: 'USD', newPound: false };
  const currency = storedCurrency(p.orderCurrency);
  if (currency === null) return refuse('UNKNOWN_CURRENCY');
  if (currency === 'USD') return { ok: true, amount, currency: 'USD', newPound: false };
  if (!mayCollectLira(p.providerCode, p.liraAllowed)) return refuse('CARRIER_NOT_FOR_LIRA');
  const courier = dollarsOnlyCourier(p.courierName);
  if (courier) return refuse('COURIER_DOLLARS_ONLY', courier);
  if (!isWholeLira(amount)) return refuse('WHOLE_LIRA_ONLY');
  return { ok: true, amount, currency: 'SYP', newPound: true };
}

/** Thrown by an adapter that learns only from the carrier's live answer who the courier is. */
export class CodRefusedError extends BadRequestException {
  constructor(readonly refusal: CodRefusal) {
    super(refusal.reason.en);
  }
}

/**
 * The carrier's own fee, when the recipient pays it together with the COD: only when it is in the COD's currency.
 * A lira COD needs a fee that says it is in lira; whole lira, because the driver collects one amount.
 */
export function feeInCodCurrency(
  price: Prisma.Decimal | number | null | undefined,
  feeCurrency: string | null | undefined,
  codCurrency: 'USD' | 'SYP',
): number | null {
  const fee = price == null ? NaN : Number(price);
  if (!Number.isFinite(fee) || fee < 0) return null;
  const named = feeCurrency?.trim();
  if (codCurrency === 'USD') return !named || named.toUpperCase() === 'USD' ? fee : null;
  return named && isSyrianPound(named) ? Math.round(fee) : null;
}

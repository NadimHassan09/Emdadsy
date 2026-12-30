/**
 * D-172: how the money of a lira order goes on a settlement line. Its COD and COD fee are already in lira and never
 * meet a rate. Its other fees are dollar prices; the settlement turns them into lira at its own rate, and the exact
 * dollars stay beside them.
 */
import { ConflictException, HttpStatus } from '@nestjs/common';
import type { Prisma, Settlement } from '@prisma/client';

import { DomainException } from '../../common/errors/domain-exceptions';
import { roundMoney, sumMoney, type MoneyInput } from '../../common/money/money';
import { feeInLira, liraToUsd } from '../../common/money/order-currency';
import type { EligibleItem } from './eligibility-source';

export const NO_RATE_TEXT = {
  en: 'There is no exchange rate. A super admin sets it on the Carriers page.',
  ar: 'لا يوجد سعر صرف. يحدده مدير النظام في صفحة الناقلون.',
};

export class NoUsableRateException extends DomainException {
  constructor() {
    super('NO_USABLE_RATE', `${NO_RATE_TEXT.en} / ${NO_RATE_TEXT.ar}`, HttpStatus.CONFLICT);
  }
}

/** D-173: the amount or the rate is not the one the person saw in the Issue window, so nothing was issued. */
export class SettlementRateChangedException extends DomainException {
  constructor(now: { newSypPerUsd: string; netSyp: string }) {
    super(
      'SETTLEMENT_RATE_CHANGED',
      'The exchange rate or the amount changed, so nothing was issued. Check the new amount and press Issue again. / تغيّر سعر الصرف أو المبلغ، فلم تُصدر التسوية. راجع المبلغ الجديد ثم اضغط إصدار مرة أخرى.',
      HttpStatus.CONFLICT,
      now,
    );
  }
}

/** D-174: 409 that carries both numbers, so the page can ask with them. The same code as for the global rate (D-161). */
export function askBeforeBigChange(globalRate: Prisma.Decimal, next: Prisma.Decimal): ConflictException {
  return new ConflictException({
    code: 'RATE_BIG_CHANGE',
    message:
      `The special rate ${next} is more than 25% away from the global rate ${globalRate}. Confirm it on the page of the settlement. / ` +
      `السعر الخاص ${next} يبعد أكثر من 25% عن السعر العام ${globalRate}. أكّده في صفحة التسوية.`,
    fields: { current: globalRate.toString(), next: next.toString() },
  });
}

export type LineMoney = Record<'codAmount' | 'codFee' | 'shippingFee' | 'fulfillmentFee' | 'subscriptionFee', Prisma.Decimal> &
  Record<'shippingFeeUsd' | 'fulfillmentFeeUsd' | 'subscriptionFeeUsd', Prisma.Decimal | null>;

/** A dollar item as it is; a lira item with its dollar fees in lira and the exact dollars beside them. */
export function lineMoneyFor(item: EligibleItem, newSypPerUsd: Prisma.Decimal | null): LineMoney {
  const cod = { codAmount: roundMoney(item.codAmount), codFee: roundMoney(item.codFee) };
  const shipping = roundMoney(item.shippingFee);
  const fulfillment = roundMoney(item.fulfillmentFee);
  const subscription = roundMoney(item.subscriptionFee);
  if (item.currency === 'USD') {
    return {
      ...cod,
      shippingFee: shipping,
      fulfillmentFee: fulfillment,
      subscriptionFee: subscription,
      shippingFeeUsd: null,
      fulfillmentFeeUsd: null,
      subscriptionFeeUsd: null,
    };
  }
  if (!newSypPerUsd) throw new NoUsableRateException();
  const lira = (usd: MoneyInput) => feeInLira(usd, newSypPerUsd);
  return {
    ...cod,
    shippingFee: lira(shipping),
    fulfillmentFee: lira(fulfillment),
    subscriptionFee: lira(subscription),
    shippingFeeUsd: shipping,
    fulfillmentFeeUsd: fulfillment,
    subscriptionFeeUsd: subscription,
  };
}

export type RateInUse = { newSypPerUsd: Prisma.Decimal | null; from: 'global' | 'settlement' };

type RateFields = Pick<Settlement, 'ownSypPerUsd' | 'newSypPerUsd' | 'rateFixedAt'>;

/**
 * The only place that decides which rate counts for a settlement: its own rate, else the one fixed when it was issued
 * (D-173), else the global one.
 */
export function rateInUse(s: RateFields, globalRate: Prisma.Decimal | null): RateInUse {
  if (s.ownSypPerUsd) return { newSypPerUsd: s.ownSypPerUsd, from: 'settlement' };
  return { newSypPerUsd: s.rateFixedAt ? s.newSypPerUsd : globalRate, from: 'global' };
}

export type FeesInDollars = Record<'codFee' | 'shipping' | 'packing' | 'subscription', Prisma.Decimal>;

/** For super admins only: the exact dollar price where there is one, else the lira divided by the settlement's rate. */
export function feesInDollars(line: Omit<LineMoney, 'codAmount'>, newSypPerUsd: Prisma.Decimal): FeesInDollars {
  return {
    codFee: liraToUsd(line.codFee, newSypPerUsd),
    shipping: line.shippingFeeUsd ?? liraToUsd(line.shippingFee, newSypPerUsd),
    packing: line.fulfillmentFeeUsd ?? liraToUsd(line.fulfillmentFee, newSypPerUsd),
    subscription: line.subscriptionFeeUsd ?? liraToUsd(line.subscriptionFee, newSypPerUsd),
  };
}

export type FeesInDollarsView = Record<keyof FeesInDollars, string>;

/** The dollars of some lira lines added up, as text. */
export function feesInDollarsView(lines: Omit<LineMoney, 'codAmount'>[], newSypPerUsd: Prisma.Decimal): FeesInDollarsView {
  const fees = lines.map((l) => feesInDollars(l, newSypPerUsd));
  const total = (key: keyof FeesInDollars) => sumMoney(fees.map((f) => f[key])).toFixed(2);
  return { codFee: total('codFee'), shipping: total('shipping'), packing: total('packing'), subscription: total('subscription') };
}

/** D-188: Emdad's charges in dollars: the fees a person reads beside each other, added up. */
export const chargesInDollars = (fees: FeesInDollarsView): string => sumMoney([fees.codFee, fees.shipping, fees.packing, fees.subscription]).toFixed(2);

/** D-174: the two rates a draft can use, for the box on its page: the special one of this settlement and the global one. */
export const rateChoice = (s: RateFields, globalRate: Prisma.Decimal | null) => ({
  special: s.ownSypPerUsd?.toString() ?? null,
  global: globalRate?.toString() ?? null,
});

/** What staff read about the rate of a settlement with lira lines: the one its amounts were counted with, and the one in use. */
export function rateView(s: RateFields & Pick<Settlement, 'status'>, globalRate: Prisma.Decimal | null) {
  if (!s.newSypPerUsd) return null;
  const { newSypPerUsd: now, from } = rateInUse(s, globalRate);
  const open = s.status === 'draft';
  return {
    newSypPerUsd: s.newSypPerUsd.toString(),
    from,
    fixedAt: s.rateFixedAt,
    /** The draft's amounts are still at another rate than today's. */
    moved: open && now !== null && !now.eq(s.newSypPerUsd),
    /** The rate in use: today's for a draft, the fixed one after that. Null when there is none. */
    now: now?.toString() ?? null,
  };
}

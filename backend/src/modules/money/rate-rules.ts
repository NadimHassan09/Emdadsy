import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { toDecimal, type MoneyInput } from '../../common/money/money';

/** NEW lira for one dollar. Outside these limits somebody typed old lira, or made a mistake. */
export const RATE_MIN = 20;
export const RATE_MAX = 2_000;
/** A rate that moves more than this is not used before a person says it is right. */
const BIG_CHANGE = 0.25;

/** A rate typed by a person: Western digits, at most 4 decimals, inside the limits. */
export function parseTypedRate(typed: unknown): Prisma.Decimal {
  const text = typeof typed === 'string' ? typed.trim() : '';
  if (/^\d{1,4}(\.\d{1,4})?$/.test(text)) {
    const rate = new Prisma.Decimal(text);
    if (rate.gte(RATE_MIN) && rate.lte(RATE_MAX)) return rate;
  }
  throw new BadRequestException({
    code: 'RATE_RANGE',
    message: 'Between 20 and 2,000 SYP for one dollar. / بين 20 و \u20662,000 SYP\u2069 لكل دولار.',
  });
}

export function isBigChange(current: MoneyInput | null, next: MoneyInput): boolean {
  if (current === null) return false;
  const now = toDecimal(current);
  return toDecimal(next).minus(now).abs().gt(now.times(BIG_CHANGE));
}

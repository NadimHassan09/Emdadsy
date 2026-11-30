import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/** Plan rates that decide what a client is charged per order. Money in USD. */
export type PlanRatesInput = {
  omsOrderFee?: Prisma.Decimal.Value | null;
  codFeePercent?: Prisma.Decimal.Value | null;
  inboundOrderFee?: Prisma.Decimal.Value | null;
  outboundOrderFee?: Prisma.Decimal.Value | null;
  fixedSubscriptionFee?: Prisma.Decimal.Value | null;
};

const MONEY = /^\d+(\.\d{1,4})?$/;
const PERCENT = /^\d{1,3}(\.\d{1,2})?$/;

function text(value: Prisma.Decimal.Value): string {
  return (typeof value === 'string' ? value : String(value)).trim();
}

function assertMoney(value: Prisma.Decimal.Value | null | undefined, label: string) {
  if (value == null) return;
  const t = text(value);
  if (!MONEY.test(t)) {
    throw new BadRequestException(`${label} must be a number of 0 or more.`);
  }
}

/**
 * Validates the rates a plan may hold. A plan where every rate is 0 is valid.
 * Fields left out are not checked (partial updates).
 */
export function validatePlanRates(rates: PlanRatesInput): void {
  if (rates.codFeePercent != null) {
    const t = text(rates.codFeePercent);
    if (!PERCENT.test(t) || new Prisma.Decimal(t).gt(100)) {
      throw new BadRequestException('The COD fee percent must be between 0 and 100, with at most 2 decimals.');
    }
  }
  assertMoney(rates.omsOrderFee, 'The OMS order fee');
  assertMoney(rates.inboundOrderFee, 'The inbound order fee');
  assertMoney(rates.outboundOrderFee, 'The outbound order fee');
  assertMoney(rates.fixedSubscriptionFee, 'The subscription fee');
}

/** Starting values for plans that existed before these fields: the outbound fee already covered OMS orders. */
export function initialNewRatesForExistingPlan(plan: {
  outboundOrderFee: Prisma.Decimal.Value;
  outboundBaseFee: Prisma.Decimal.Value;
}): { omsOrderFee: string; codFeePercent: string } {
  const outbound = new Prisma.Decimal(plan.outboundOrderFee);
  const fee = outbound.gt(0) ? outbound : new Prisma.Decimal(plan.outboundBaseFee);
  return { omsOrderFee: fee.toDecimalPlaces(2).toFixed(2), codFeePercent: '0.00' };
}

export type RateRevision = { effectiveFrom: Date } & Record<string, unknown>;

/**
 * The revision in force at `at`: the latest one that started on or before it.
 * An order older than every revision uses the earliest one. Returns null when there are none.
 */
export function ratesEffectiveAt<T extends RateRevision>(revisions: T[], at: Date): T | null {
  if (revisions.length === 0) return null;
  const sorted = [...revisions].sort((a, b) => a.effectiveFrom.getTime() - b.effectiveFrom.getTime());
  let current = sorted[0];
  for (const revision of sorted) {
    if (revision.effectiveFrom.getTime() <= at.getTime()) current = revision;
    else break;
  }
  return current;
}

/** Fields whose change starts a new revision. */
export const REVISION_RATE_FIELDS = [
  'omsOrderFee',
  'codFeePercent',
  'inboundOrderFee',
  'outboundOrderFee',
  'fixedSubscriptionFee',
] as const;

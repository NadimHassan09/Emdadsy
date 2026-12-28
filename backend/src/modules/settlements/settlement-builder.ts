/**
 * Milestone 10 part B (FIN-0094): the draft builder rules, kept pure so they are unit-tested.
 */
import type { EligibilityPeriod, EligibleItem } from './eligibility-source';
import { COD_CORRECTED_BEFORE } from './late-cod';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * D-110: a settlement period is whole days and its "to" day is included. Eligibility filters
 * `from` inclusive and `to` exclusive (Milestone 9), so the end passed on is the day after.
 */
export function eligibilityPeriod(s: { periodFrom: Date | null; periodTo: Date | null }): EligibilityPeriod {
  return {
    from: s.periodFrom ?? null,
    to: s.periodTo ? new Date(s.periodTo.getTime() + DAY_MS) : null,
  };
}

const hasFlag = (item: EligibleItem, flag: string): boolean => {
  const flags = (item.ruleSnapshot as { flags?: unknown })?.flags;
  return Array.isArray(flags) && flags.includes(flag);
};

/** Milestone 9 marks an order whose fee was never fixed (no Milestone 8 snapshot). */
export const feeNotFixed = (item: EligibleItem): boolean => hasFlag(item, 'fee_not_fixed');

/**
 * D-108: the builder takes every eligible item except those whose fee is not fixed (nothing is
 * guessed); those stay listed under "Items ready to settle" for the admin to see. D-170: a COD that may
 * have been paid by a hand-typed correction already (`corrected`) is left to the admin the same way.
 */
export function builderPick(items: EligibleItem[]): { take: EligibleItem[]; skipped: EligibleItem[]; corrected: EligibleItem[] } {
  const take: EligibleItem[] = [];
  const skipped: EligibleItem[] = [];
  const corrected: EligibleItem[] = [];
  for (const i of items) (feeNotFixed(i) ? skipped : hasFlag(i, COD_CORRECTED_BEFORE) ? corrected : take).push(i);
  return { take, skipped, corrected };
}

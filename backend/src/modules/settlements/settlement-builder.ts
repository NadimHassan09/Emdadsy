/**
 * Milestone 10 part B (FIN-0094): the draft builder rules, kept pure so they are unit-tested.
 */
import type { EligibilityPeriod, EligibleItem } from './eligibility-source';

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

/** Milestone 9 marks an order whose fee was never fixed (no Milestone 8 snapshot). */
export function feeNotFixed(item: EligibleItem): boolean {
  const flags = (item.ruleSnapshot as { flags?: unknown })?.flags;
  return Array.isArray(flags) && flags.includes('fee_not_fixed');
}

/**
 * D-108: the builder takes every eligible item except those whose fee is not fixed (nothing is
 * guessed); those stay listed under "Items ready to settle" for the admin to see.
 */
export function builderPick(items: EligibleItem[]): { take: EligibleItem[]; skipped: EligibleItem[] } {
  const take: EligibleItem[] = [];
  const skipped: EligibleItem[] = [];
  for (const i of items) (feeNotFixed(i) ? skipped : take).push(i);
  return { take, skipped };
}

import { LocationType } from '@prisma/client';

/** Legacy preset intervals kept for quick-select buttons in UI. */
export const CYCLE_COUNT_INTERVAL_DAYS = [7, 30, 90] as const;

export const MIN_CYCLE_COUNT_INTERVAL_DAYS = 1;
export const MAX_CYCLE_COUNT_INTERVAL_DAYS = 365;

/** Built-in default schedule when staff have not configured one (30 days at 09:00 Aleppo / UTC+03:00). */
export const DEFAULT_CYCLE_COUNT_INTERVAL_DAYS = 30;
export const DEFAULT_CYCLE_COUNT_RUN_HOUR = 9;
export const DEFAULT_CYCLE_COUNT_RUN_MINUTE = 0;

/** Aleppo / Syria (Asia/Damascus) is fixed UTC+03:00 (no DST). */
export const ALEPPO_UTC_OFFSET_MINUTES = 180;
/** Backward-compatible alias for ALEPPO_UTC_OFFSET_MINUTES. */
export const DAMASCUS_UTC_OFFSET_MINUTES = ALEPPO_UTC_OFFSET_MINUTES;

export const CYCLE_COUNT_ACTIVE_STATUSES = [
  'scheduled',
  'in_progress',
  'pending_review',
] as const;

/** Location types that hold countable stock (aligned with adjustments). */
export const CYCLE_COUNT_LOCATION_TYPES: LocationType[] = [
  'internal',
  'fridge',
  'quarantine',
  'scrap',
];

export function isValidCycleCountInterval(days: number): boolean {
  return (
    Number.isInteger(days) &&
    days >= MIN_CYCLE_COUNT_INTERVAL_DAYS &&
    days <= MAX_CYCLE_COUNT_INTERVAL_DAYS
  );
}

export function isValidCycleCountRunTime(hour: number, minute: number): boolean {
  return (
    Number.isInteger(hour) &&
    hour >= 0 &&
    hour <= 23 &&
    Number.isInteger(minute) &&
    minute >= 0 &&
    minute <= 59
  );
}

export function addDays(from: Date, days: number): Date {
  return new Date(from.getTime() + days * 86_400_000);
}

/**
 * Compute the next scheduled execution timestamp at `runHour:runMinute` in Aleppo time (UTC+03:00).
 *
 * - When `afterExecution` is false (default — when creating/updating a schedule):
 *   if today's `runHour:runMinute` in Aleppo time is still in the future, run TODAY at that time;
 *   otherwise schedule `intervalDays` calendar days later at `runHour:runMinute`.
 * - When `afterExecution` is true (advancing after a run completes, or initializing a built-in default):
 *   always schedule `intervalDays` calendar days after `from` at `runHour:runMinute`.
 */
export function computeNextScheduledRunAt(
  from: Date,
  intervalDays: number,
  runHour = DEFAULT_CYCLE_COUNT_RUN_HOUR,
  runMinute = DEFAULT_CYCLE_COUNT_RUN_MINUTE,
  opts?: { afterExecution?: boolean },
): Date {
  const offsetMs = ALEPPO_UTC_OFFSET_MINUTES * 60_000;
  const aleppoNow = new Date(from.getTime() + offsetMs);

  if (!opts?.afterExecution) {
    const todayCandidateUtc = Date.UTC(
      aleppoNow.getUTCFullYear(),
      aleppoNow.getUTCMonth(),
      aleppoNow.getUTCDate(),
      runHour,
      runMinute,
      0,
      0,
    );
    const todayCandidate = new Date(todayCandidateUtc - offsetMs);
    if (todayCandidate.getTime() > from.getTime()) {
      return todayCandidate;
    }
  }

  const targetAleppoUtc = Date.UTC(
    aleppoNow.getUTCFullYear(),
    aleppoNow.getUTCMonth(),
    aleppoNow.getUTCDate() + intervalDays,
    runHour,
    runMinute,
    0,
    0,
  );
  return new Date(targetAleppoUtc - offsetMs);
}

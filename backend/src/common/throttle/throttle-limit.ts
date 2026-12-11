/**
 * Global API rate limit: requests per IP per minute (ThrottlerModule in app.module.ts).
 *
 * The default of 120 is what staging, production and the demo use; they do not set THROTTLE_LIMIT.
 * Only the throwaway browser-flow stack (.github/scripts/docker-compose.e2e.yml) raises it: every
 * Playwright request there comes from one IP, so the whole suite shares one bucket.
 */
export const DEFAULT_THROTTLE_LIMIT = 120;

export function throttleLimitFromEnv(raw: string | undefined): number {
  const value = (raw ?? '').trim();
  if (!/^\d+$/.test(value)) return DEFAULT_THROTTLE_LIMIT;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 1 ? n : DEFAULT_THROTTLE_LIMIT;
}

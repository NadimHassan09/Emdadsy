import { DEFAULT_THROTTLE_LIMIT, throttleLimitFromEnv } from './throttle-limit';

describe('throttleLimitFromEnv (global API rate limit per IP per minute)', () => {
  it('keeps the default of 120 when THROTTLE_LIMIT is not set (staging, production, demo)', () => {
    expect(DEFAULT_THROTTLE_LIMIT).toBe(120);
    expect(throttleLimitFromEnv(undefined)).toBe(120);
    expect(throttleLimitFromEnv('')).toBe(120);
    expect(throttleLimitFromEnv('  ')).toBe(120);
  });

  it('uses a valid positive whole number (the e2e stack sets a higher one)', () => {
    expect(throttleLimitFromEnv('1200')).toBe(1200);
    expect(throttleLimitFromEnv(' 300 ')).toBe(300);
  });

  it('falls back to the default for anything that is not a positive whole number', () => {
    for (const bad of ['0', '-5', 'abc', '12.5', '1e3', 'Infinity', 'NaN']) {
      expect(throttleLimitFromEnv(bad)).toBe(120);
    }
  });
});

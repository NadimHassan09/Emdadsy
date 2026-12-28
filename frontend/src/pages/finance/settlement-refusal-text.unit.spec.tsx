// @vitest-environment jsdom
import { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { afterEach, describe, expect, it } from 'vitest';

import { api } from '../../api/client';
import { apiErrorMessage } from './SettlementsPage';

/** What the page receives when the server answers like this (through the real API client). */
async function refusal(status?: number, data?: unknown): Promise<unknown> {
  const adapter = (config: InternalAxiosRequestConfig) =>
    Promise.reject(
      new AxiosError('Request failed', 'ERR_BAD_REQUEST', config, {}, status ? { status, data, statusText: '', headers: {}, config } : undefined),
    );
  return api.post('/finance/settlements/s-1/settle', {}, { adapter }).then(
    () => assertNever(),
    (err: unknown) => err,
  );
}
const assertNever = () => {
  throw new Error('the request must be refused');
};
const FALLBACK = 'The change was refused.';
const review = { success: false, error: { code: 'INVALID_STATE', message: '1 line(s) need review. Press "Check sources". / 1 سطر يحتاج إلى مراجعة.' } };

describe('why a settlement change was refused', () => {
  afterEach(() => document.documentElement.removeAttribute('dir'));

  it('shows the reason the server gave, in the language of the page', async () => {
    const err = await refusal(409, review);
    expect(apiErrorMessage(err, FALLBACK)).toBe('1 line(s) need review. Press "Check sources".');
    document.documentElement.dir = 'rtl';
    expect(apiErrorMessage(err, FALLBACK)).toBe('1 سطر يحتاج إلى مراجعة.');
  });

  it('shows a plain NestJS message too', async () => {
    expect(apiErrorMessage(await refusal(400, { statusCode: 400, message: ['Choose the client.'] }), FALLBACK)).toBe('Choose the client.');
  });

  it('keeps the general text when no reason came back', async () => {
    expect(apiErrorMessage(await refusal(), FALLBACK)).toBe(FALLBACK);
    expect(apiErrorMessage(await refusal(502, '<html>Bad gateway</html>'), FALLBACK)).toBe(FALLBACK);
    expect(apiErrorMessage(undefined, FALLBACK)).toBe(FALLBACK);
  });
});

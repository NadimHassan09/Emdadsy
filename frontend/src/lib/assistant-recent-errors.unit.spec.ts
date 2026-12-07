// @vitest-environment jsdom
import type { AxiosAdapter, AxiosResponse } from 'axios';
import { beforeEach, describe, expect, it } from 'vitest';

import { api } from '../api/client';
import { clearAccessToken, setAccessToken } from '../auth/authStorage';
import {
  MAX_RECENT_ERRORS,
  clearRecentClientErrors,
  getRecentClientErrors,
  recordClientError,
  stripToPath,
} from './assistant-recent-errors';

beforeEach(() => {
  clearRecentClientErrors();
  window.history.pushState({}, '', '/oms/orders?tab=1');
});

describe('recent client errors', () => {
  it('caps at 20, keeping the newest', () => {
    for (let i = 0; i < 25; i++) recordClientError({ apiUrl: `/x/${i}`, status: 500, message: 'm' });
    const list = getRecentClientErrors();
    expect(list).toHaveLength(MAX_RECENT_ERRORS);
    expect(list[0].apiPath).toBe('/x/5');
    expect(list[19].apiPath).toBe('/x/24');
  });

  it('keeps only page, apiPath, status, message and time', () => {
    recordClientError({ apiUrl: '/orders', status: 404, message: 'Not found' });
    const [e] = getRecentClientErrors();
    expect(Object.keys(e).sort()).toEqual(['apiPath', 'at', 'message', 'page', 'status']);
    expect(e.page).toBe('/oms/orders');
    expect(e.status).toBe(404);
    expect(Number.isNaN(Date.parse(e.at))).toBe(false);
  });

  it('strips the query string, fragment and origin', () => {
    expect(stripToPath('/orders?email=a@b.c&token=abc')).toBe('/orders');
    expect(stripToPath('https://api.example.com/v1/orders?x=1#top')).toBe('/v1/orders');
    recordClientError({ apiUrl: '/orders?secret=1', status: 500, message: 'm' });
    expect(JSON.stringify(getRecentClientErrors())).not.toContain('secret');
  });

  it('never keeps a body, header or token from a failed request (via the axios interceptor)', async () => {
    setAccessToken('TOKEN-ABC-123', false);
    const adapter: AxiosAdapter = (config) =>
      Promise.reject(
        Object.assign(new Error('Request failed with status code 500'), {
          isAxiosError: true,
          config,
          response: {
            status: 500,
            data: { error: { message: 'Something broke' }, secretBody: 'RESPONSE-BODY-XYZ' },
            headers: { 'set-cookie': 'COOKIE-XYZ' },
            config,
          } as unknown as AxiosResponse,
        }),
      );
    await api
      .post('/inventory/adjust?token=QUERY-TOKEN', { password: 'REQUEST-BODY-XYZ' }, { adapter })
      .catch(() => undefined);
    const list = getRecentClientErrors();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ apiPath: '/inventory/adjust', status: 500, message: 'Something broke' });
    const dump = JSON.stringify(list);
    for (const leak of ['TOKEN-ABC-123', 'REQUEST-BODY-XYZ', 'RESPONSE-BODY-XYZ', 'COOKIE-XYZ', 'QUERY-TOKEN', 'Bearer']) {
      expect(dump).not.toContain(leak);
    }
    clearAccessToken();
  });

  it('is cleared on logout', () => {
    recordClientError({ apiUrl: '/a', status: 500, message: 'm' });
    expect(getRecentClientErrors()).toHaveLength(1);
    clearAccessToken({ keepPersist: true });
    expect(getRecentClientErrors()).toHaveLength(0);
  });
});

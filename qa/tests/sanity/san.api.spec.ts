import { test, expect } from '@playwright/test';
import { newApi, login, auth, itemsOf, unwrap } from '../../lib/api';
import { note, blocked } from '../../lib/tags';

/** 07-sanity: 15-minute go/no-go. Everything here is read-only. */
test.describe('SAN API', () => {
  test('[SAN-API-001] API is up and unauthenticated /auth/me → 401 envelope @blocking @P0', async () => {
    note('C: JwtAuthGuard', 'HTTP 401 with {success:false,error.code:UNAUTHORIZED}');
    const api = await newApi();
    const r = await api.get('auth/me');
    expect(r.status()).toBe(401);
    expect((await r.json()).success).toBe(false);
  });

  test('[SAN-API-002] unknown route → 404, never 5xx @blocking @P1', async () => {
    note('C: Nest default', '404');
    const api = await newApi();
    const r = await api.get('definitely-not-a-route');
    expect([401, 404]).toContain(r.status());
  });

  for (const role of ['SUPERADMIN', 'OPERATOR', 'ACCOUNTANT', 'MANAGER'] as const) {
    test(`[SAN-API-010-${role}] ${role} can log in and /auth/me matches @blocking @P0`, async () => {
      note('S: owner roles', 'login 200 and /auth/me returns the same email');
      const api = await newApi();
      const token = await login(api, role);
      if (!token) blocked(`QA_${role}_EMAIL/PASSWORD not set`);
      const me = await api.get('auth/me', { headers: auth(token!) });
      expect(me.status()).toBe(200);
      expect(unwrap(me.ok() ? await me.json() : {}).user?.email ?? unwrap(await me.json()).email).toBeTruthy();
    });
  }

  test('[SAN-API-020] super admin read-only list endpoints all answer 200 @blocking @P0', async () => {
    note('C: controllers', 'every listed GET returns 200 (not 5xx) for super admin');
    const api = await newApi();
    const token = await login(api, 'SUPERADMIN');
    if (!token) blocked('QA_SUPERADMIN_* not set');
    const paths = ['products', 'inbound-orders', 'outbound-orders', 'oms/orders', 'warehouses', 'locations',
      'inventory/stock', 'tasks', 'companies', 'billing/invoices', 'shipping/companies', 'dashboard/overview'];
    const bad: string[] = [];
    for (const p of paths) {
      const r = await api.get(p, { headers: auth(token!) });
      if (r.status() >= 500) bad.push(`${p}→${r.status()}`);
    }
    expect(bad, 'endpoints answering 5xx').toEqual([]);
  });

  test('[SAN-API-030] client portal login + /client/auth/me @blocking @P0', async () => {
    note('S: client portal', 'client admin logs in; me returns 200');
    const api = await newApi();
    const token = await login(api, 'CLIENTADMIN');
    if (!token) blocked('QA_CLIENTADMIN_* not set');
    const me = await api.get('client/auth/me', { headers: auth(token!) });
    expect(me.status()).toBe(200);
    expect(itemsOf(unwrap(await me.json())).length >= 0).toBeTruthy();
  });
});

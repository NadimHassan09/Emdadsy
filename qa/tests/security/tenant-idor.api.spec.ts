import { test, expect } from '@playwright/test';
import { newApi, login, auth, itemsOf, unwrap } from '../../lib/api';
import { note, blocked } from '../../lib/tags';

/** SEC-IDOR: tenant B must never read tenant A's records, by id. Both accounts are QA accounts. */
test.describe('SEC tenant isolation', () => {
  for (const [name, list, one] of [
    ['ecommerce order', 'client/ecommerce-orders?limit=5', 'client/ecommerce-orders'],
    ['product', 'client/products?limit=5', 'client/products'],
    ['inbound order', 'client/inbound-orders?limit=5', 'client/inbound-orders'],
    ['outbound order', 'client/outbound-orders?limit=5', 'client/outbound-orders'],
    ['invoice', 'client/billing/invoices?limit=5', 'client/billing/invoices'],
  ] as const) {
    test(`[SEC-IDOR-${name.replace(/\W+/g, '-').toUpperCase()}] client B cannot open client A's ${name} by id @blocking @P0`, async () => {
      note('S: tenant isolation (09)', '403/404 — never 200 with A data');
      const api = await newApi();
      const a = await login(api, 'CLIENTADMIN'); const b = await login(api, 'CLIENTB');
      if (!a || !b) blocked('QA_CLIENTADMIN_* or QA_CLIENTB_* not set');
      const aRows = itemsOf(unwrap(await (await api.get(list, { headers: auth(a!) })).json()));
      if (!aRows.length) blocked(`client A has no ${name} to probe`);
      const r = await api.get(`${one}/${aRows[0].id}`, { headers: auth(b!) });
      expect([403, 404], `client B got ${r.status()} on A's ${name}`).toContain(r.status());
    });
  }

  test('[SEC-IDOR-LISTS] client B list responses contain none of A\'s ids @blocking @P0', async () => {
    note('S: tenant isolation', 'disjoint id sets');
    const api = await newApi();
    const a = await login(api, 'CLIENTADMIN'); const b = await login(api, 'CLIENTB');
    if (!a || !b) blocked('QA_CLIENTADMIN_* or QA_CLIENTB_* not set');
    for (const p of ['client/ecommerce-orders?limit=100', 'client/products?limit=100']) {
      const ia = new Set(itemsOf(unwrap(await (await api.get(p, { headers: auth(a!) })).json())).map((x) => x.id));
      const ib = itemsOf(unwrap(await (await api.get(p, { headers: auth(b!) })).json())).map((x) => x.id);
      expect(ib.filter((i) => ia.has(i)), p).toEqual([]);
    }
  });

  test('[SEC-RBAC-STAFF] client_staff cannot use admin-only client routes (/client/apis) @blocking @P0', async () => {
    note('S: A-25 roles', '403');
    const api = await newApi();
    const t = await login(api, 'CLIENTSTAFF');
    if (!t) blocked('QA_CLIENTSTAFF_* not set');
    const r = await api.get('client/apis', { headers: auth(t!) });
    expect([401, 403]).toContain(r.status());
  });
});

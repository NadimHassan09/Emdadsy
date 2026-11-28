import { test, expect } from '@playwright/test';
import { newApi, ZERO_UUID } from '../../lib/api';
import { note, blocked } from '../../lib/tags';
import { as, list, auth, hasSql, sql, noFixture } from './_helpers';

/** 03 §2.1 Tenancy & RLS. Accounts: client A (CLIENTADMIN), client B (CLIENTB, second tenant), super admin. */
const LISTS: Array<[string, string]> = [
  ['products', 'client/products?limit=100'],
  ['ecommerce orders', 'client/ecommerce-orders?limit=100'],
  ['inbound orders', 'client/inbound-orders?limit=100'],
  ['invoices', 'client/billing/invoices?limit=100'],
  ['notifications', 'client/notifications?limit=100'],
];

test.describe('IT-TEN tenancy & RLS', () => {
  test('[IT-TEN-001] client A lists only company-A data; B ids absent and 404/403 by id @blocking @P0', async () => {
    note('S: tenant isolation (09)', 'A and B id sets disjoint on every list; every B id opened by A → 403/404', ['A-25']);
    const a = await as('CLIENTADMIN'); const b = await as('CLIENTB');
    const leaks: string[] = [];
    for (const [name, path] of LISTS) {
      const ia = new Set((await list(a.api, a.h, path)).map((x) => x.id));
      const bRows = await list(b.api, b.h, path);
      for (const row of bRows.slice(0, 5)) {
        if (ia.has(row.id)) leaks.push(`${name}: B id ${row.id} present in A list`);
      }
      const base = path.split('?')[0];
      if (name !== 'notifications' && name !== 'invoices' && bRows[0]) {
        const r = await a.api.get(`${base}/${bRows[0].id}`, { headers: a.h });
        if (![403, 404].includes(r.status())) leaks.push(`${name}: A opened B's ${bRows[0].id} → ${r.status()}`);
      }
    }
    const fin = await a.api.get('client/finances/summary', { headers: a.h });
    expect(fin.status(), 'client finance summary reachable').toBeLessThan(500);
    expect(leaks).toEqual([]);
  });

  test('[IT-TEN-002] client A cannot PATCH/DELETE B resources (404/403, B record unchanged) @blocking @P0', async () => {
    note('S: tenant isolation', '403/404 and B record updatedAt unchanged (non-destructive probe: PATCH {} only; DELETE only on a random uuid)');
    const a = await as('CLIENTADMIN'); const b = await as('CLIENTB');
    const bad: string[] = [];
    for (const base of ['client/products', 'client/inbound-orders', 'client/ecommerce-orders']) {
      const row = (await list(b.api, b.h, `${base}?limit=1`))[0];
      if (!row) continue;
      const before = (await (await b.api.get(`${base}/${row.id}`, { headers: b.h })).text());
      const r = await a.api.patch(`${base}/${row.id}`, { headers: a.h, data: {} });
      if (![400, 403, 404].includes(r.status())) bad.push(`PATCH ${base}/B-id → ${r.status()}`);
      const after = (await (await b.api.get(`${base}/${row.id}`, { headers: b.h })).text());
      if (before !== after) bad.push(`${base}/${row.id} changed after A's PATCH`);
      const d = await a.api.delete(`${base}/${ZERO_UUID}`, { headers: a.h });
      if (d.status() >= 500) bad.push(`DELETE ${base}/random → ${d.status()}`);
    }
    if (!bad.length && !(await list(b.api, b.h, 'client/products?limit=1')).length) blocked('client B has no records to probe');
    expect(bad).toEqual([]);
  });

  test('[IT-TEN-003] RLS: tenant tables return 0 rows with no company set (SQL as app role) @blocking @P0', async () => {
    note('S: withTenantRls (tenant-rls.ts)', 'as the app DB role, without set_config(app.current_company_id) tenant tables expose 0 rows; with a company set only that company', ['A-RLS-ROLE']);
    if (!hasSql()) blocked('QA_DATABASE_URL not set (must connect as the same non-superuser role the app uses)');
    const rows = sql(`select count(*) from products`);
    const own = sql(`select current_user, (select rolsuper or rolbypassrls from pg_roles where rolname=current_user)`)[0];
    expect(own[1], `connected role ${own[0]} bypasses RLS: test would be meaningless (use the app role)`).toBe('f');
    expect(Number(rows[0][0]), 'products visible with no tenant context').toBe(0);
  });

  test('[IT-TEN-004] admin without company header on tenant endpoint: consistent, documented behaviour @nonblocking @P1', async () => {
    note('S: V-016 "Select a tenant company"', 'no 5xx; a 400 carries error.code; UI selector is a UI concern', ['V-016']);
    const s = await as('SUPERADMIN');
    const odd: string[] = [];
    for (const p of ['returns?limit=5', 'products?limit=5', 'oms/orders?limit=5']) {
      const r = await s.api.get(p, { headers: s.h });
      if (r.status() >= 500) odd.push(`${p} → ${r.status()}`);
      if (r.status() === 400) { const j = await r.json().catch(() => ({})); if (!j?.error?.code) odd.push(`${p}: 400 without error.code`); }
    }
    expect(odd).toEqual([]);
  });

  test('[IT-TEN-005] super admin X-Company-Id switches tenant; client role header is ignored @blocking @P0', async () => {
    note('S: tenancy', 'admin products under company X contain only X; client A with X-Company-Id=B sees identical list as without it');
    const s = await as('SUPERADMIN'); const a = await as('CLIENTADMIN');
    const comps = await list(s.api, s.h, 'companies');
    if (comps.length < 2) blocked('need ≥2 companies');
    const [c1, c2] = comps;
    const p1 = await list(s.api, auth(s.token, c1.id), 'products?limit=100');
    const p2 = await list(s.api, auth(s.token, c2.id), 'products?limit=100');
    const wrong = [...p1.filter((p) => p.companyId && p.companyId !== c1.id), ...p2.filter((p) => p.companyId && p.companyId !== c2.id)];
    expect(wrong.map((p) => p.id), 'products from a different company than the header').toEqual([]);
    const own = (await list(a.api, a.h, 'client/products?limit=100')).map((x) => x.id).sort();
    const spoof = (await list(a.api, auth(a.token, c2.id), 'client/products?limit=100')).map((x) => x.id).sort();
    expect(spoof, 'client role must ignore X-Company-Id').toEqual(own);
  });

  test('[IT-TEN-006] websocket rooms: client A never receives B events @nonblocking @P1', async () => {
    note('S: realtime tenancy', 'A socket receives none of B\'s events');
    blocked('needs socket.io-client + a B-side trigger (mutation fixture); not available in qa deps');
  });

  test('[IT-TEN-007] public document links: tampered/expired/unsigned → 403/410, never 200/5xx @blocking @P0', async () => {
    note('C: GET /documents/public/:id/:filename?exp&sig', 'signature binds id: bad sig 403, past exp 403/410, missing sig 400/403', ['A-PDFSIG']);
    const api = await newApi();
    const id = ZERO_UUID;
    const future = Math.floor(Date.now() / 1000) + 3600, past = Math.floor(Date.now() / 1000) - 3600;
    const cases: Array<[string, string]> = [
      ['bad sig', `exp=${future}&sig=deadbeef`], ['expired', `exp=${past}&sig=deadbeef`], ['unsigned', ''],
    ];
    const bad: string[] = [];
    for (const [n, q] of cases) {
      const r = await api.get(`documents/public/${id}/x.pdf${q ? '?' + q : ''}`);
      if (![400, 403, 404, 410].includes(r.status())) bad.push(`${n} → ${r.status()}`);
    }
    expect(bad).toEqual([]);
  });
});

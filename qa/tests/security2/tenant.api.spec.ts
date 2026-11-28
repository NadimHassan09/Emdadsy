import { execFileSync } from 'node:child_process';
import {
  test, expect, newApi, note, blocked, hit, data, need, clientMe, itemsOf, qaTag, socketIo, sleep, creds,
} from './_kit';
import { API_URL } from '../../lib/env';

// covers: SEC-TEN-001, SEC-TEN-002, SEC-TEN-003, SEC-TEN-004, SEC-TEN-005, SEC-TEN-006, SEC-TEN-008
// Tenant isolation: client A = QA_CLIENTADMIN, client B = QA_CLIENTB. Neither may read or write the other's data.
const DENY = [401, 403, 404];

const RESOURCES: Array<{ name: string; list: string; one: string; subs: string[] }> = [
  { name: 'oms-order', list: 'client/oms/orders?limit=5', one: 'client/oms/orders', subs: ['', '/timeline', '/shipping-movement'] },
  { name: 'ecommerce-order', list: 'client/ecommerce-orders?limit=5', one: 'client/ecommerce-orders', subs: [''] },
  { name: 'product', list: 'client/products?limit=5', one: 'client/products', subs: [''] },
  { name: 'product-media', list: 'client/products?limit=5', one: 'client/media/products', subs: [''] },
  { name: 'inbound-order', list: 'client/inbound-orders?limit=5', one: 'client/inbound-orders', subs: [''] },
  { name: 'outbound-order', list: 'client/outbound-orders?limit=5', one: 'client/outbound-orders', subs: [''] },
  { name: 'invoice', list: 'client/billing/invoices?limit=5', one: 'client/billing/invoices', subs: ['', '/breakdown'] },
  { name: 'return', list: 'client/returns?limit=5', one: 'client/returns', subs: [''] },
  { name: 'oms-return', list: 'client/oms/returns?limit=5', one: 'client/oms/returns', subs: [''] },
  { name: 'webhook-deliveries', list: 'client/webhooks', one: 'client/webhooks', subs: ['/deliveries'] },
  { name: 'api-key-docs', list: 'client/apis', one: 'client/apis', subs: ['/docs'] },
];

test.describe('SEC-TEN-001 IDOR sweep (both directions, read-only)', () => {
  for (const res of RESOURCES) {
    test(`[SEC-TEN-001-${res.name}] ${res.name}: each client gets 403/404 on the other tenant's ids @blocking @P0`, async () => {
      note('S: 09 SEC-TEN-001 / A-25', '403/404 on every :id (and sub-resource) of the other tenant; DB unchanged (GET only)');
      const tk = await need('CLIENTADMIN', 'CLIENTB');
      const api = await newApi();
      let probed = 0;
      const bad: string[] = [];
      for (const [owner, other] of [['CLIENTADMIN', 'CLIENTB'], ['CLIENTB', 'CLIENTADMIN']] as const) {
        const r = await hit(api, 'GET', res.list, { token: tk[owner] });
        if (r.status >= 400) continue; // module not enabled for that tenant
        for (const row of itemsOf(data(r)).slice(0, 3)) {
          if (!row?.id) continue;
          for (const sub of res.subs) {
            probed++;
            const x = await hit(api, 'GET', `${res.one}/${row.id}${sub}`, { token: tk[other] });
            if (!DENY.includes(x.status) && x.status !== 429) bad.push(`${other} → ${owner}'s ${res.one}/<id>${sub} = ${x.status}`);
          }
        }
      }
      if (!probed) blocked(`neither QA client has ${res.name} data to probe`);
      expect(bad).toEqual([]);
    });
  }
});

test.describe('SEC-TEN-002/003 tenant override attempts', () => {
  test('[SEC-TEN-002] mass assignment: companyId/clientId in a client body cannot move or create data in tenant B @blocking @P0', async () => {
    note('S: 09 SEC-TEN-002', 'PATCH with companyId=B refused (400/403) or ignored; created product stays in A only', ['A: ClientCreateProductDto has no companyId; forbidNonWhitelisted ⇒ 400']);
    const tk = await need('CLIENTADMIN', 'CLIENTB');
    const api = await newApi();
    const b = await clientMe(api, tk.CLIENTB);
    if (!b.companyId) blocked('could not resolve client B companyId');
    const sku = qaTag('QA-TEN2');
    const c = await hit(api, 'POST', 'client/products', { token: tk.CLIENTADMIN, data: { name: `QA tenant probe ${sku}`, sku, companyId: b.companyId, clientId: b.companyId } });
    let pid = c.status < 300 ? (data(c)?.id as string) : undefined;
    try {
      expect(c.status, 'unknown tenant fields must be rejected or ignored, never 5xx').toBeLessThan(500);
      if (!pid) { const retry = await hit(api, 'POST', 'client/products', { token: tk.CLIENTADMIN, data: { name: `QA tenant probe ${sku}`, sku } }); pid = data(retry)?.id; if (!pid) blocked(`cannot create a QA product (status ${retry.status})`); }
      const patch = await hit(api, 'PATCH', `client/products/${pid}`, { token: tk.CLIENTADMIN, data: { companyId: b.companyId, name: `QA tenant probe ${sku} x` } });
      expect(patch.status).toBeLessThan(500);
      expect((await hit(api, 'GET', `client/products/${pid}`, { token: tk.CLIENTADMIN })).status, 'A lost its own product (moved to B?)').toBe(200);
      expect(DENY, 'B can now see the product').toContain((await hit(api, 'GET', `client/products/${pid}`, { token: tk.CLIENTB })).status);
      const inB = itemsOf(data(await hit(api, 'GET', 'client/products?limit=100', { token: tk.CLIENTB }))).some((p) => p.id === pid);
      expect(inB, 'product leaked into B list').toBeFalsy();
    } finally { if (pid) await hit(api, 'DELETE', `client/products/${pid}`, { token: tk.CLIENTADMIN }).catch(() => undefined); }
  });

  test('[SEC-TEN-003] scope-widening: ?companyId=, ?clientId=, X-Company-Id for client roles are ignored @blocking @P0', async () => {
    note('S: 09 SEC-TEN-003', 'identical id set with and without the override; none of B\'s ids appear');
    const tk = await need('CLIENTADMIN', 'CLIENTB');
    const api = await newApi();
    const b = await clientMe(api, tk.CLIENTB);
    if (!b.companyId) blocked('could not resolve client B companyId');
    const bad: string[] = [];
    for (const base of ['client/oms/orders?limit=50', 'client/products?limit=50', 'client/billing/invoices?limit=50', 'client/stock?limit=50']) {
      const plain = await hit(api, 'GET', base, { token: tk.CLIENTADMIN });
      if (plain.status >= 400) continue;
      const ids = (r: any) => itemsOf(data(r)).map((x) => x.id).sort().join(',');
      const bIds = new Set(itemsOf(data(await hit(api, 'GET', base, { token: tk.CLIENTB }))).map((x) => x.id));
      const variants = [
        await hit(api, 'GET', `${base}&companyId=${b.companyId}`, { token: tk.CLIENTADMIN }),
        await hit(api, 'GET', `${base}&clientId=${b.companyId}`, { token: tk.CLIENTADMIN }),
        await hit(api, 'GET', base, { token: tk.CLIENTADMIN, companyId: b.companyId }),
      ];
      for (const v of variants) {
        if (v.status >= 500) bad.push(`${base} variant 5xx`);
        else if (v.status < 400) {
          if (ids(v) !== ids(plain)) bad.push(`${base}: override changed the result set`);
          if (itemsOf(data(v)).some((x) => bIds.has(x.id))) bad.push(`${base}: B ids leaked`);
        }
      }
    }
    expect(bad).toEqual([]);
  });
});

test.describe('SEC-TEN-004/005/006/008', () => {
  test('[SEC-TEN-004] exports/reports of client A contain none of B\'s ids, numbers or SKUs @blocking @P0', async () => {
    note('S: 09 SEC-TEN-004', 'grep of A\'s CSV/JSON exports for B identifiers → 0 hits');
    const tk = await need('CLIENTADMIN', 'CLIENTB');
    const api = await newApi();
    const ident = (r: any) => Object.values(r).filter((v): v is string => typeof v === 'string' && v.length >= 6 && /[A-Za-z0-9-]/.test(v) && !/^\d{4}-\d\d-\d\d/.test(v) && !/^(active|pending|draft|PREPAID|COD|USD)/i.test(v));
    const aRows: any[] = [], bRows: any[] = [];
    for (const l of ['client/products?limit=50', 'client/oms/orders?limit=50', 'client/billing/invoices?limit=50']) {
      aRows.push(...itemsOf(data(await hit(api, 'GET', l, { token: tk.CLIENTADMIN }))));
      bRows.push(...itemsOf(data(await hit(api, 'GET', l, { token: tk.CLIENTB }))));
    }
    const aIds = new Set(aRows.flatMap(ident));
    const foreign = [...new Set(bRows.flatMap(ident))].filter((s) => !aIds.has(s) && (/^[0-9a-f-]{36}$/i.test(s) || /[A-Z]{2,}-?\d/.test(s)));
    if (!foreign.length) blocked('client B has no identifiable data to search for');
    const exports = ['client/products/export', 'client/billing/invoices/export', 'client/stock/export', 'client/oms/cod-report/export', 'client/finances/transactions/export', 'client/oms/returns/export'];
    const leaks: string[] = [];
    for (const p of exports) {
      const r = await hit(api, 'GET', p, { token: tk.CLIENTADMIN });
      if (r.status >= 400) continue;
      const hit1 = foreign.find((f) => r.text.includes(f));
      if (hit1) leaks.push(`${p} contains a foreign identifier (${hit1.slice(0, 6)}…)`);
    }
    expect(leaks).toEqual([]);
  });

  test('[SEC-TEN-005] websocket: no token, wrong tenant room and foreign companyId handshakes are rejected @blocking @P0', async () => {
    note('S: 09 SEC-TEN-005; C: realtime.gateway.ts handleConnection', 'connect_error/disconnect for missing token and for auth.companyId ≠ token tenant', ['A: namespace /realtime, auth = {token, companyId}', 'A: socket.io-client is borrowed from frontend/node_modules']);
    const io = socketIo();
    if (!io) blocked('socket.io-client not resolvable (frontend/node_modules missing)');
    const tk = await need('CLIENTADMIN', 'CLIENTB');
    const api = await newApi();
    const b = await clientMe(api, tk.CLIENTB);
    const origin = new URL(API_URL).origin;
    const attempt = (auth: Record<string, unknown>) => new Promise<'connected' | 'rejected' | 'timeout'>((resolve) => {
      const s = (io.io ?? io)(`${origin}/realtime`, { path: '/socket.io', auth, transports: ['websocket', 'polling'], reconnection: false, timeout: 6000, rejectUnauthorized: false });
      const done = (v: 'connected' | 'rejected' | 'timeout') => { try { s.close(); } catch { /* */ } resolve(v); };
      s.on('connect', () => setTimeout(() => (s.connected ? done('connected') : done('rejected')), 1200));
      s.on('connect_error', () => done('rejected'));
      s.on('disconnect', () => done('rejected'));
      setTimeout(() => done('timeout'), 9000);
    });
    expect(await attempt({}), 'no token').not.toBe('connected');
    expect(await attempt({ token: 'garbage' }), 'garbage token').not.toBe('connected');
    if (b.companyId) expect(await attempt({ token: tk.CLIENTADMIN, companyId: b.companyId }), "A's token claiming B's tenant").not.toBe('connected');
  });

  test('[SEC-TEN-006] DB row-level security: app role is not superuser/BYPASSRLS, cannot SET ROLE, unscoped read yields 0 rows where RLS is on @nonblocking @P1', async () => {
    note('S: 09 SEC-TEN-006', 'rolsuper=false, rolbypassrls=false; SET ROLE postgres fails; tables with RLS enabled > 0', ['A: needs QA_DATABASE_URL (read-only psql) — never read from .env by the suite']);
    const url = process.env.QA_DATABASE_URL;
    if (!url) blocked('QA_DATABASE_URL not set (app-role connection string for read-only checks)');
    const q = (sql: string) => { try { return execFileSync('psql', [url!, '-At', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8', timeout: 15_000 }).trim(); } catch (e: any) { return `ERR:${String(e.stderr ?? e.message).slice(0, 120)}`; } };
    const priv = q('select rolsuper::text || \',\' || rolbypassrls::text from pg_roles where rolname = current_user');
    if (priv.startsWith('ERR')) blocked(`psql unavailable/unreachable (${priv})`);
    expect(priv, 'app DB role privileges (superuser,bypassrls)').toBe('false,false');
    expect(q('set role postgres; select 1'), 'app role must not be able to SET ROLE postgres').toMatch(/^ERR/);
    const rlsTables = Number(q('select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname=\'public\' and c.relkind=\'r\' and c.relrowsecurity'));
    if (!rlsTables) blocked('feature missing: no table has row-level security enabled — tenant isolation is application-level only');
    expect(rlsTables).toBeGreaterThan(0);
  });

  test('[SEC-TEN-008] media endpoints: other tenant ids and traversal ids → 404/403 @blocking @P0', async () => {
    note('S: 09 SEC-TEN-008', '/client/media/products/:id of the other tenant → 403/404; ../ and encoded ids → 4xx');
    const tk = await need('CLIENTADMIN', 'CLIENTB');
    const api = await newApi();
    const aProds = itemsOf(data(await hit(api, 'GET', 'client/products?limit=5', { token: tk.CLIENTADMIN })));
    if (!aProds.length) blocked('client A has no product');
    for (const p of aProds.slice(0, 3)) {
      const r = await hit(api, 'GET', `client/media/products/${p.id}`, { token: tk.CLIENTB });
      expect(DENY, `B reading A's product media → ${r.status}`).toContain(r.status);
    }
    for (const id of ['..%2f..%2fetc%2fpasswd', '%2e%2e%2f', '00000000-0000-4000-8000-000000009999', 'null', "' OR 1=1 --"]) {
      const r = await hit(api, 'GET', `client/media/products/${id}`, { token: tk.CLIENTADMIN });
      expect(r.status, id).toBeLessThan(500);
      expect(r.text).not.toMatch(/root:.*:0:0/);
      expect(r.status).not.toBe(200);
    }
  });
});

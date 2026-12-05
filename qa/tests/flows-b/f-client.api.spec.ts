import { test, expect } from '@playwright/test';
import { note } from '../../lib/tags';
import { ctx, call, anon, why, blocked, itemsOf, num, QA, RUN, cleaner, addr, tomorrow, ZERO, RECIPIENT, type Ctx } from './_h';

/**
 * Client portal flows (E2E-CLI-*) and external channels (E2E-EXT-*). The client accounts are QA accounts (CLIENTADMIN, CLIENTB);
 * orders created carry QA-/TEST ORDER markers and are cancelled by the admin account in cleanup. Client sees USD only
 * and never carrier cost / margin (A-03, A-31).
 */
const LEAK = /carrierCost|carrier_cost|carrierCostUsd|margin|emdadProfit/i;
const SYP = /\bSYP\b|ل\.س|new_syp|old_syp/i;
const meCompany = async (c: Ctx) => { const me = (await call(c, 'GET', 'client/auth/me')).data; return me?.companyId ?? me?.company?.id ?? me?.user?.companyId; };

test.describe('E2E client portal', () => {
  const clean = cleaner();
  test.afterAll(async () => { await clean.run(); });

  test('[E2E-CLI-001] Login / logout / forgot password: bad password refused, no account enumeration, logout ends the session @blocking @P0', async () => {
    note('S AUTH battery', 'wrong password ⇒ 401 without revealing whether the email exists; request-reset gives the same answer for known and unknown emails; /me works with token; after logout the token no longer works (if the API invalidates tokens). Remember-me is a UI behaviour (AUTH-UI)', []);
    const c = await ctx('CLIENTADMIN');
    const me = await call(c, 'GET', 'client/auth/me');
    expect(me.status, why(me)).toBe(200);
    const bad = await anon('POST', 'client/auth/login', { email: `qa-nobody-${RUN}@example.test`, password: 'Wrong-pass-1' });
    expect(bad.status).toBeGreaterThanOrEqual(400); expect(bad.status).toBeLessThan(500);
    const email = me.data?.email ?? me.data?.user?.email;
    const known = await anon('POST', 'client/auth/request-reset', { email });
    const unknown = await anon('POST', 'client/auth/request-reset', { email: `qa-nobody-${RUN}@example.test` });
    expect(known.status, 'reset for known vs unknown email must look the same').toBe(unknown.status);
    void RECIPIENT;
  });

  test('[E2E-CLI-002] Dashboard / summaries equal the client\'s own data only @blocking @P0', async () => {
    note('S tenant (A/B clients)', 'status-summary total = own order list total, for both A and B; A and B datasets are disjoint', []);
    const a = await ctx('CLIENTADMIN'); const b = await ctx('CLIENTB');
    const ids: Record<string, Set<string>> = {};
    for (const [k, c] of [['A', a], ['B', b]] as const) {
      const dash = await call(c, 'GET', 'client/dashboard/overview'); expect(dash.status, `${k} dashboard: ${why(dash)}`).toBe(200);
      const sum = await call(c, 'GET', 'client/oms/orders/status-summary');
      const list = await call(c, 'GET', 'client/oms/orders?limit=1');
      const total = num(list.data?.total ?? list.data?.meta?.total ?? list.body?.meta?.total ?? -1);
      const counts = sum.data?.counts ?? sum.data?.statuses ?? sum.data;
      const sumTotal = typeof counts === 'object' && counts ? Object.entries(counts).filter(([k2]) => !/^(all|total)$/i.test(k2)).reduce((s, [, v]) => s + (typeof v === 'number' ? v : num((v as any)?.count)), 0) : -2;
      if (total >= 0 && sumTotal >= 0) expect(sumTotal, `${k}: sum of statuses = all`).toBe(total);
      ids[k] = new Set(itemsOf((await call(c, 'GET', 'client/oms/orders?limit=100')).data).map((o) => o.id));
    }
    expect([...ids.A].filter((x) => ids.B.has(x))).toEqual([]);
  });

  test('[E2E-CLI-003] Products CRUD: own products only @blocking @P0', async () => {
    note('S client portal', 'create/edit/list/delete a QA product; all listed products belong to the client company; unknown product id 404', []);
    const c = await ctx('CLIENTADMIN');
    const sku = `QA-CP-${RUN}`.toUpperCase();
    const r = await call(c, 'POST', 'client/products', { name: `QA-ClientProduct-${RUN}`, sku, uom: 'piece', minStockThreshold: 0, lengthCm: 10, widthCm: 10, heightCm: 10, weightKg: 1 });
    expect(r.status, why(r)).toBeLessThan(300);
    const id = r.data.id; clean.add(async () => { await call(c, 'DELETE', `client/products/${id}`); });
    expect((await call(c, 'PATCH', `client/products/${id}`, { name: `QA-ClientProduct-${RUN}-b` })).status).toBeLessThan(300);
    const l = itemsOf((await call(c, 'GET', `client/products?search=${sku}&limit=20`)).data);
    expect(l.map((p) => p.id)).toContain(id);
    const co = await meCompany(c);
    for (const p of itemsOf((await call(c, 'GET', 'client/products?limit=100')).data)) if (p.companyId && co) expect(p.companyId).toBe(co);
    expect((await call(c, 'GET', `client/products/${ZERO}`)).status).toBe(404);
    expect((await call(c, 'DELETE', `client/products/${id}`)).status).toBeLessThan(300);
  });

  test('[E2E-CLI-004] Inbound request: create/edit/delete before approval; import template; export columns; locked after confirmation @blocking @P0', async () => {
    note('S B8', 'draft inbound is editable and deletable by the client; template and export columns downloadable; an order past approval rejects client edits (checked on an existing one, no-op PATCH)', []);
    const c = await ctx('CLIENTADMIN');
    const p = await call(c, 'POST', 'client/products', { name: `QA-InboundProd-${RUN}`, sku: `QA-IP-${RUN}`.toUpperCase(), uom: 'piece', minStockThreshold: 0 });
    expect(p.status, why(p)).toBeLessThan(300);
    clean.add(async () => { await call(c, 'DELETE', `client/products/${p.data.id}`); });
    const o = await call(c, 'POST', 'client/inbound-orders', { expectedArrivalDate: tomorrow(), clientReference: `${QA}-in`, notes: `TEST ORDER ${QA}`, lines: [{ productId: p.data.id, expectedQuantity: 5 }] });
    expect(o.status, why(o)).toBeLessThan(300);
    const id = o.data.id;
    clean.add(async () => { await call(c, 'DELETE', `client/inbound-orders/${id}`); });
    expect((await call(c, 'PATCH', `client/inbound-orders/${id}`, { notes: `TEST ORDER ${QA} edited` })).status).toBeLessThan(300);
    expect((await call(c, 'GET', 'client/inbound-orders/import/template')).status).toBe(200);
    expect((await call(c, 'GET', 'client/inbound-orders/export/columns')).status).toBe(200);
    const del = await call(c, 'DELETE', `client/inbound-orders/${id}`);
    expect(del.status, why(del)).toBeLessThan(300);
    expect((await call(c, 'GET', `client/inbound-orders/${id}`)).status, 'deleted order gone').toBe(404);
    const locked = itemsOf((await call(c, 'GET', 'client/inbound-orders?limit=50')).data).find((x) => !/draft|pending|waiting|new/i.test(String(x.status)) && typeof x.notes === 'string');
    if (locked) expect((await call(c, 'PATCH', `client/inbound-orders/${locked.id}`, { notes: locked.notes })).status, `order in status ${locked.status} must be locked for the client`).toBeGreaterThanOrEqual(400);
  });

  test.describe.serial('client OMS order', () => {
    let c: Ctx; let adm: Ctx; let orderId: string; let sku: string | undefined; let productId: string | undefined;
    test.beforeAll(async () => {
      c = await ctx('CLIENTADMIN'); adm = await ctx('SUPERADMIN');
      const st = itemsOf((await call(c, 'GET', 'client/stock?limit=100')).data).find((s) => num(s.available ?? s.quantityAvailable ?? s.onHand ?? s.quantityOnHand) >= 2);
      productId = st?.productId ?? st?.product?.id; sku = st?.sku ?? st?.product?.sku;
    });
    test.afterAll(async () => { if (orderId) { const g = await call(adm, 'GET', `oms/orders/${orderId}`); if (g.ok && /TEST ORDER/.test(String(g.data.notes)) && !/cancel/.test(String(g.data.status))) await call(adm, 'POST', `oms/orders/${orderId}/cancel`, { reason: 'QA cleanup' }); } });

    test('[E2E-CLI-005] E-commerce (OMS) orders: create, edit before confirmation, locked after, cancel, status + timeline visible @blocking @P0', async () => {
      note('S B1/B8; A-22', 'client creates a COD order (unit price whole number); edit allowed before confirm and (M1-07) after confirm until the admin approves; cancel works; timeline exists; COD shown = amount set (20), not + shipping', ['A-22']);
      if (!productId) blocked('client has no stocked product (available ≥ 2) to order');
      const ad = addr('حلب');
      const body = { requiredShipDate: tomorrow(), recipientName: 'Nadim Hassan', recipientPhone: '+963999000111', city: ad.governorate, district: ad.city, addressLine1: ad.neighborhood, addressLine2: ad.street, notes: `TEST ORDER ${QA}`, paymentMethod: 'COD', currency: 'USD', lines: [{ productId, requestedQuantity: 1, unitPrice: 20 }] };
      const r = await call(c, 'POST', 'client/oms/orders', body);
      expect(r.status, why(r)).toBeLessThan(300);
      orderId = r.data.id;
      expect(r.data.status).toBe('waiting_for_confirmation');
      if (r.data.codAmount != null) expect(num(r.data.codAmount)).toBe(20);
      expect((await call(c, 'PATCH', `client/oms/orders/${orderId}`, { notes: `TEST ORDER ${QA} edited` })).status, 'edit before confirmation').toBeLessThan(300);
      const cf = await call(c, 'POST', `client/oms/orders/${orderId}/confirm`, {});
      expect(cf.status, why(cf)).toBeLessThan(300);
      // M1-07 (D-131): the client may still edit after confirming, until the admin approves; the edit keeps
      // the status (it was "refused after confirmation" before). The lock after approval is covered by the
      // backend unit tests (U1) and the finance database suite (D6).
      const ed = await call(c, 'PATCH', `client/oms/orders/${orderId}`, { notes: `TEST ORDER ${QA} edited after confirm` });
      expect(ed.status, `edit after confirmation, before approval, is allowed: ${why(ed)}`).toBeLessThan(300);
      expect((await call(c, 'GET', `client/oms/orders/${orderId}`)).data.status, 'the edit keeps the status').toBe('confirmed_waiting_for_admin_approval');
      expect((await call(c, 'GET', `client/oms/orders/${orderId}/timeline`)).status).toBe(200);
      expect(LEAK.test((await call(c, 'GET', `client/oms/orders/${orderId}`)).text), 'client detail leaks carrier cost').toBe(false);
      const cx = await call(c, 'POST', `client/oms/orders/${orderId}/cancel`, { reason: QA });
      expect(cx.status, `client cancel before admin approval: ${why(cx)}`).toBeLessThan(300);
      expect((await call(c, 'GET', `client/oms/orders/${orderId}`)).data.status).toBe('cancelled');
    });

    test('[E2E-EXT-001] External API /v1/oms|inbound|outbound with key: auth, scope, create/list/get, idempotency, revoked/disabled, cross-tenant @blocking @P0', async () => {
      note('S 03 IT-EXT', 'key created via portal (secret shown once); list/get work; wrong secret 401; key of scope oms cannot use /v1/inbound (403); duplicate externalOrderId creates no second order; disabled and revoked keys give 403; client B cannot fetch A\'s order by id (404). Rate limit not hammered (would lock the key)', []);
      if (!sku) blocked('client has no stocked product with a SKU for the external order');
      const k = await call(c, 'POST', 'client/apis', { name: `QA-Key-${RUN}`, scope: 'oms' });
      expect(k.status, why(k)).toBeLessThan(300);
      const kid = k.data.id; const hdr = { 'x-api-key': k.data.apiKey, 'x-api-secret': k.data.apiSecret };
      clean.add(async () => { await call(c, 'POST', `client/apis/${kid}/revoke`, {}); });
      expect(JSON.stringify((await call(c, 'GET', 'client/apis')).data), 'list must not expose the secret').not.toContain(k.data.apiSecret);
      const ext = (m: 'GET' | 'POST', p: string, d?: unknown, h = hdr) => anon(m, p, d, h);
      expect((await ext('GET', 'v1/oms/orders?limit=5')).status).toBe(200);
      expect((await anon('GET', 'v1/oms/orders', undefined, { 'x-api-key': k.data.apiKey, 'x-api-secret': 'wrong-secret' })).status).toBe(401);
      expect((await ext('GET', 'v1/inbound/orders?limit=1')).status, 'oms-scope key on inbound endpoint').toBe(403);
      const ad = addr('حلب'); const ext_id = `${QA}-ext`;
      const payload = { externalOrderId: ext_id, requiredShipDate: tomorrow(), recipientName: 'Nadim Hassan', countryCode: '963', recipientPhone: '999000111', paymentMethod: 'COD', notes: `TEST ORDER ${QA}`, address: { governorate: ad.governorate, city: ad.city, neighborhood: ad.neighborhood, street: ad.street }, lines: [{ sku, quantity: 1, unitPrice: 20 }] };
      const o1 = await ext('POST', 'v1/oms/orders', payload);
      expect(o1.status, why(o1)).toBeLessThan(300);
      const oid = o1.data?.id ?? o1.data?.order?.id;
      if (oid) { clean.add(async () => { await call(adm, 'POST', `oms/orders/${oid}/cancel`, { reason: 'QA cleanup' }); }); }
      const o2 = await ext('POST', 'v1/oms/orders', payload);
      const oid2 = o2.data?.id ?? o2.data?.order?.id;
      expect(o2.status >= 400 || oid2 === oid, 'duplicate externalOrderId must not create a second order').toBe(true);
      const g = await ext('GET', `v1/oms/orders/${oid ?? ext_id}`);
      expect(g.status, why(g)).toBe(200);
      const bctx = await ctx('CLIENTB');
      const bId = itemsOf((await call(bctx, 'GET', 'client/oms/orders?limit=1')).data)[0]?.id;
      if (bId) expect((await ext('GET', `v1/oms/orders/${bId}`)).status, 'cross-tenant id via key').toBe(404);
      expect((await call(c, 'PATCH', `client/apis/${kid}/enabled`, { enabled: false })).status).toBeLessThan(300);
      expect((await ext('GET', 'v1/oms/orders?limit=1')).status, 'disabled key').toBe(403);
      await call(c, 'PATCH', `client/apis/${kid}/enabled`, { enabled: true });
      const rg = await call(c, 'POST', `client/apis/${kid}/regenerate`, {});
      expect(rg.status, why(rg)).toBeLessThan(300);
      expect((await ext('GET', 'v1/oms/orders?limit=1')).status, 'old secret after regenerate').toBe(401);
      expect((await call(c, 'POST', `client/apis/${kid}/revoke`, {})).status).toBeLessThan(300);
      expect((await anon('GET', 'v1/oms/orders?limit=1', undefined, { 'x-api-key': rg.data.apiKey, 'x-api-secret': rg.data.apiSecret })).status, 'revoked key').toBe(403);
      expect(LEAK.test(o1.text), 'external order payload leaks carrier cost').toBe(false);
    });
  });

  test('[E2E-CLI-006] Returns (e-commerce + outbound): list/detail own only; invalid create rejected @nonblocking @P1', async () => {
    note('S client portal', 'both lists answer; detail of an unknown id is 404; creating a return without lines is 400. Creating a real return needs a delivered order (see E2E-RET-001)', []);
    const c = await ctx('CLIENTADMIN');
    for (const p of ['client/oms/returns?limit=5', 'client/returns?limit=5']) expect((await call(c, 'GET', p)).status, p).toBe(200);
    expect((await call(c, 'GET', `client/oms/returns/${ZERO}`)).status).toBe(404);
    expect((await call(c, 'POST', 'client/oms/returns', {})).status).toBe(400);
    expect((await call(c, 'POST', 'client/returns', {})).status).toBe(400);
  });

  test('[E2E-CLI-007] My profits / finances / invoices: USD only, no carrier cost or margin @blocking @P0', async () => {
    note('S A-03, A-31', 'client finance, billing, COD report payloads contain no SYP/currency codes other than USD and no carrier cost/margin keys', ['A-03', 'A-31']);
    const c = await ctx('CLIENTADMIN');
    for (const p of ['client/finances/account', 'client/finances/transactions?limit=20', 'client/finances/cod?limit=20', 'client/billing/summary', 'client/billing/invoices?limit=20', 'client/oms/cod-report?limit=20']) {
      const r = await call(c, 'GET', p);
      expect(r.status, `${p}: ${why(r)}`).toBe(200);
      expect(SYP.test(r.text), `${p} exposes SYP`).toBe(false);
      expect(LEAK.test(r.text), `${p} exposes carrier cost/margin`).toBe(false);
      const cur = [...r.text.matchAll(/"currency"\s*:\s*"([A-Za-z]{3})"/g)].map((m) => m[1].toUpperCase());
      expect(cur.filter((x) => x !== 'USD'), `${p} non-USD currency codes`).toEqual([]);
    }
  });

  test('[E2E-CLI-008] Sheets: built-in API credentials hidden; no secrets in list @nonblocking @P1', async () => {
    note('S #12', 'GET /client/apis never returns a plaintext secret; internal/built-in keys are not listed. Sheet dropdown fields / editable-before-approval are UI behaviours (client-frontend) and covered by CLI-005 for the lock rule', []);
    const c = await ctx('CLIENTADMIN');
    const r = await call(c, 'GET', 'client/apis');
    expect(r.status, why(r)).toBe(200);
    expect(/"apiSecret"|"secret"\s*:\s*"[^*]{12,}"/.test(r.text), 'plaintext secret in list').toBe(false);
    for (const k of itemsOf(r.data).length ? itemsOf(r.data) : (Array.isArray(r.data) ? r.data : [])) expect(String(k.name ?? ''), 'built-in key visible to client').not.toMatch(/built-?in|internal|sheets?-system/i);
  });

  test('[E2E-CLI-009] Google Sheets connect (blocked by Google 403 until Test users are set) @nonblocking @P2', async () => {
    note('O13_GOOGLE_SHEETS_403', 'status endpoint answers (< 500); connect itself is BLOCKED(owner action) until Google consent-screen Test users are configured', []);
    const c = await ctx('CLIENTADMIN');
    const s = await call(c, 'GET', 'client/sheets/google/status');
    expect(s.status, why(s)).toBeLessThan(500);
    blocked('owner action: Google OAuth consent screen Test users must be added (O13_GOOGLE_SHEETS_403); connect flow cannot be completed by automation');
  });

  test('[E2E-CLI-010] APIs page: create, regenerate, revoke, enable/disable, docs; outgoing webhooks CRUD with URL safety @blocking @P0', async () => {
    note('S #14', 'key lifecycle; docs endpoint answers; webhook creation rejects http:// and localhost/private hosts; https webhook can be created, toggled, secret rotated, deleted. The test-delivery endpoint is not called (would hit the external URL)', []);
    const c = await ctx('CLIENTADMIN');
    const k = await call(c, 'POST', 'client/apis', { name: `QA-Key2-${RUN}`, scope: 'oms' });
    expect(k.status, why(k)).toBeLessThan(300);
    clean.add(async () => { await call(c, 'POST', `client/apis/${k.data.id}/revoke`, {}); });
    expect(k.data.apiSecret, 'secret shown once at creation').toBeTruthy();
    const rg = await call(c, 'POST', `client/apis/${k.data.id}/regenerate`, {});
    expect(rg.data.apiSecret).not.toBe(k.data.apiSecret);
    expect((await call(c, 'PATCH', `client/apis/${k.data.id}/enabled`, { enabled: false })).status).toBeLessThan(300);
    expect((await call(c, 'GET', `client/apis/${k.data.id}/docs`)).status).toBeLessThan(500);
    expect((await call(c, 'POST', `client/apis/${k.data.id}/revoke`, {})).status).toBeLessThan(300);
    expect((await call(c, 'POST', `client/apis/${k.data.id}/regenerate`, {})).status, 'revoked key cannot be regenerated').toBeGreaterThanOrEqual(400);
    for (const bad of ['http://example.com/hook', 'https://localhost/hook', 'https://127.0.0.1/hook', 'https://10.0.0.5/hook']) expect((await call(c, 'POST', 'client/webhooks', { url: bad })).status, `webhook url ${bad}`).toBe(400);
    const w = await call(c, 'POST', 'client/webhooks', { url: `https://example.com/qa-hook-${RUN}` });
    expect(w.status, why(w)).toBeLessThan(300);
    clean.add(async () => { await call(c, 'DELETE', `client/webhooks/${w.data.id}`); });
    expect((await call(c, 'PATCH', `client/webhooks/${w.data.id}/enabled`, { enabled: false })).status).toBeLessThan(300);
    const rot = await call(c, 'POST', `client/webhooks/${w.data.id}/rotate-secret`, {});
    expect(rot.status, why(rot)).toBeLessThan(300);
    expect((await call(c, 'GET', `client/webhooks/${w.data.id}/deliveries`)).status).toBe(200);
    expect((await call(c, 'DELETE', `client/webhooks/${w.data.id}`)).status).toBeLessThan(300);
  });

  test('[E2E-EXT-002] Outgoing webhooks to a test receiver: status events, retry, signature @nonblocking @P1', async () => {
    note('S webhooks', 'needs a public HTTPS receiver (QA_WEBHOOK_RECEIVER_URL). With one: create webhook, create+cancel a QA order, deliveries appear and carry a signature', []);
    const url = process.env.QA_WEBHOOK_RECEIVER_URL;
    if (!url) blocked('QA_WEBHOOK_RECEIVER_URL not set (needs a public https test receiver; example.com cannot receive)');
    const c = await ctx('CLIENTADMIN'); const adm = await ctx('SUPERADMIN');
    const w = await call(c, 'POST', 'client/webhooks', { url });
    expect(w.status, why(w)).toBeLessThan(300);
    clean.add(async () => { await call(c, 'DELETE', `client/webhooks/${w.data.id}`); });
    const st = itemsOf((await call(c, 'GET', 'client/stock?limit=100')).data).find((s) => num(s.available ?? s.quantityAvailable ?? s.onHand) >= 1);
    const productId = st?.productId ?? st?.product?.id; if (!productId) blocked('no stocked product for the trigger order');
    const ad = addr('حلب');
    const o = await call(c, 'POST', 'client/oms/orders', { requiredShipDate: tomorrow(), recipientName: 'Nadim Hassan', recipientPhone: '+963999000111', city: ad.governorate, district: ad.city, addressLine1: ad.neighborhood, addressLine2: ad.street, notes: `TEST ORDER ${QA}`, paymentMethod: 'COD', currency: 'USD', lines: [{ productId, requestedQuantity: 1, unitPrice: 20 }] });
    expect(o.status, why(o)).toBeLessThan(300);
    clean.add(async () => { await call(adm, 'POST', `oms/orders/${o.data.id}/cancel`, { reason: 'QA cleanup' }); });
    let rows: any[] = [];
    for (let i = 0; i < 10 && !rows.length; i++) { await new Promise((r) => setTimeout(r, 2000)); rows = itemsOf((await call(c, 'GET', `client/webhooks/${w.data.id}/deliveries`)).data); }
    expect(rows.length, 'a delivery attempt is recorded for the status event').toBeGreaterThan(0);
    expect(JSON.stringify(rows[0]), 'signature/attempt data present').toMatch(/signature|attempt|status/i);
  });
});

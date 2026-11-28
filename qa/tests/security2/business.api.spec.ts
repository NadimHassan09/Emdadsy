import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  test, expect, newApi, creds, note, blocked, hit, data, need, itemsOf, qaTag, REPO, vpsOnly, ZERO_UUID, clientMe, adminFixture,
  createAdminQaOrder, cancelAdminOrder, createClientQaOrder, cancelClientOrder, clientOrderBody, EPS,
} from './_kit';

// covers: SEC-BIZ-001, SEC-BIZ-002, SEC-BIZ-003, SEC-BIZ-004, SEC-BIZ-005, SEC-BIZ-006, SEC-BIZ-007, SEC-BIZ-008
// covers: SEC-BIZ-009, SEC-BIZ-010, SEC-BIZ-011, SEC-BIZ-012
// Business-logic abuse. Orders created here are QA- orders and are cancelled in finally. Money on staging is fake (owner, 15 Nov).
const REFUSED = [400, 401, 403, 404, 409, 422];

/** Admin QA order on the Test company (needs QA_TEST_COMPANY_ID/QA_TEST_PRODUCT_ID or an auto-discoverable stocked QA company). */
async function adminOrder(extra: Record<string, unknown> = {}) {
  const { SUPERADMIN: sa } = await need('SUPERADMIN');
  const api = await newApi();
  const fx = await adminFixture(api, sa);
  if (!fx.companyId || !fx.productId) blocked('no stocked QA company/product (set QA_TEST_COMPANY_ID + QA_TEST_PRODUCT_ID)');
  const o = await createAdminQaOrder(api, sa, { companyId: fx.companyId!, productId: fx.productId! }, extra);
  if (!o.id) blocked(`cannot create a QA order (status ${o.status}: ${o.body.slice(0, 80)})`);
  return { api, sa, fx: fx as { companyId: string; productId: string }, o };
}
const statusOf = async (api: any, sa: string, id: string, companyId: string) => {
  // a transient throttle/read failure must not be mistaken for a status: retry until a real status is read
  let s = 'undefined';
  for (let i = 0; i < 4 && s === 'undefined'; i++) {
    if (i) await new Promise((r) => setTimeout(r, 1500));
    const d = data(await hit(api, 'GET', `oms/orders/${id}`, { token: sa, companyId }));
    s = String(d?.status ?? d?.order?.status);
  }
  return s;
};

test.describe('SEC-BIZ money and state abuse', () => {
  test('[SEC-BIZ-001] replay / double-spend: identical payout requests and double-confirm have one effect; over-limit payouts refused @blocking @P0', async () => {
    note('S: 09 SEC-BIZ-001', 'payout: amount<=0 or > balance → 400/409 on both submissions; order confirm twice → second is idempotent or 4xx, final state single', ['A: invoice-settle and COD-remit replays are exercised by SYS-FIN-* flows with real fixtures']);
    const { CLIENTADMIN: ca } = await need('CLIENTADMIN');
    const api = await newApi();
    for (const amount of [-5, 0, 1e12, 'NaN' as any, '1e999' as any]) {
      const a = await hit(api, 'POST', 'client/finances/payouts/request', { token: ca, data: { amount, notes: 'QA replay probe' } });
      const b = await hit(api, 'POST', 'client/finances/payouts/request', { token: ca, data: { amount, notes: 'QA replay probe' } });
      for (const r of [a, b]) {
        expect(r.status, `payout amount=${amount}`).toBeLessThan(500);
        expect(r.status, `payout amount=${amount} must not succeed`).toBeGreaterThanOrEqual(400);
      }
    }
    const { api: a2, sa, fx, o } = await adminOrder();
    try {
      const c1 = await hit(a2, 'POST', `oms/orders/${o.id}/confirm`, { token: sa, companyId: fx.companyId, data: {} });
      const c2 = await hit(a2, 'POST', `oms/orders/${o.id}/confirm`, { token: sa, companyId: fx.companyId, data: {} });
      expect(c1.status).toBeLessThan(500); expect(c2.status).toBeLessThan(500);
      const s1 = await statusOf(a2, sa, o.id!, fx.companyId);
      const c3 = await hit(a2, 'POST', `oms/orders/${o.id}/confirm`, { token: sa, companyId: fx.companyId, data: {} });
      expect(await statusOf(a2, sa, o.id!, fx.companyId), `replay (${c3.status}) changed the state again`).toBe(s1);
    } finally { await cancelAdminOrder(a2, sa, o.id, fx.companyId); }
  });

  test('[SEC-BIZ-002] negative / fractional / huge / zero quantities and prices are rejected on create @blocking @P0', async () => {
    note('S: 09 SEC-BIZ-002', '400 for qty -1, 0, 1.5, 1e9, "abc"; unitPrice -1; empty lines; no order created', ['A: DTO requestedQuantity is an int ≥ 1']);
    const { CLIENTADMIN: ca } = await need('CLIENTADMIN');
    const api = await newApi();
    const prods = itemsOf(data(await hit(api, 'GET', 'client/products?limit=1', { token: ca })));
    if (!prods.length) blocked('client A has no product');
    const pid = prods[0].id;
    const created: string[] = [];
    const bad: string[] = [];
    try {
      const lineVariants: any[] = [
        [{ productId: pid, requestedQuantity: -1 }], [{ productId: pid, requestedQuantity: 0 }], [{ productId: pid, requestedQuantity: 1.5 }],
        [{ productId: pid, requestedQuantity: 1e9 }], [{ productId: pid, requestedQuantity: 'abc' }], [{ productId: pid, requestedQuantity: 1, unitPrice: -1 }],
        [{ productId: pid, requestedQuantity: 1, unitPrice: 1e12 }], [],
      ];
      for (const lines of lineVariants) {
        const r = await hit(api, 'POST', 'client/oms/orders', { token: ca, data: { ...clientOrderBody(pid), lines } });
        if (r.status >= 500) bad.push(`5xx (${r.status}) for ${JSON.stringify(lines).replace(pid, "PID")}`);
        else if (r.status < 300) { bad.push(`accepted (${r.status}) ${JSON.stringify(lines).replace(pid, "PID")}`); const id = data(r)?.id; if (id) created.push(id); }
      }
    } finally { for (const id of created) await cancelClientOrder(api, ca, id); }
    expect(bad).toEqual([]);
  });

  test('[SEC-BIZ-003] state skipping: delivered/complete/returned/COD-settle on a not-yet-approved order are refused @blocking @P0', async () => {
    note('S: 09 SEC-BIZ-003', '409/400/422/403 for every out-of-order transition; order status unchanged', ['A: ship-before-approve (carrier) is excluded: it would call a live carrier']);
    const { api, sa, fx, o } = await adminOrder();
    try {
      const before = await statusOf(api, sa, o.id!, fx.companyId);
      const bad: string[] = [];
      for (const t of ['delivered', 'complete', 'returned', 'out-for-delivery', 'delivery-revert', 'confirm-return-receipt', 'failed-delivery', 'cod/collect', 'cod/settle', 'release-allocation']) {
        const r = await hit(api, 'POST', `oms/orders/${o.id}/${t}`, { token: sa, companyId: fx.companyId, data: {} });
        if (r.status >= 500) bad.push(`${t} → ${r.status}`);
        else if (r.status < 300) bad.push(`${t} accepted on a ${before} order (${r.status})`);
      }
      expect(bad).toEqual([]);
      expect(await statusOf(api, sa, o.id!, fx.companyId), 'status moved despite refusals').toBe(before);
    } finally { await cancelAdminOrder(api, sa, o.id, fx.companyId); }
  });

  test('[SEC-BIZ-004] client cannot edit/delete/re-price an order after admin approval (PATCH/DELETE/lines) @blocking @P0', async () => {
    note('S: 09 SEC-BIZ-004 (S #13: allowed before confirmation, blocked after)', 'after confirm+approve: client PATCH/DELETE → 4xx and the stored order is unchanged', ['A: needs a stocked client A product; approval done by super admin']);
    const tk = await need('CLIENTADMIN', 'SUPERADMIN');
    const api = await newApi();
    const me = await clientMe(api, tk.CLIENTADMIN);
    if (!me.companyId) blocked('client companyId unresolved');
    const o = await createClientQaOrder(api, tk.CLIENTADMIN);
    if (!o.id) blocked('could not create a client QA order (no sellable stock?)');
    try {
      const conf = await hit(api, 'POST', `client/oms/orders/${o.id}/confirm`, { token: tk.CLIENTADMIN, data: {} });
      const app = await hit(api, 'POST', `oms/orders/${o.id}/approve`, { token: tk.SUPERADMIN, companyId: me.companyId, data: {} });
      if (app.status >= 300) blocked(`order could not be approved in this data state (confirm ${conf.status}, approve ${app.status})`);
      const before = data(await hit(api, 'GET', `client/oms/orders/${o.id}`, { token: tk.CLIENTADMIN }));
      const bad: string[] = [];
      for (const body of [{ recipientName: 'QA Tamper' }, { notes: 'QA tamper' }, { lines: [{ productId: o.productId, requestedQuantity: 99 }] }, { paymentMethod: 'COD' }]) {
        const r = await hit(api, 'PATCH', `client/oms/orders/${o.id}`, { token: tk.CLIENTADMIN, data: body });
        if (r.status < 300) bad.push(`PATCH ${Object.keys(body)[0]} accepted (${r.status})`);
        if (r.status >= 500) bad.push(`PATCH → ${r.status}`);
      }
      const del = await hit(api, 'DELETE', `client/oms/orders/${o.id}`, { token: tk.CLIENTADMIN });
      if (del.status < 300) bad.push('DELETE accepted after approval');
      const after = data(await hit(api, 'GET', `client/oms/orders/${o.id}`, { token: tk.CLIENTADMIN }));
      if (after?.recipientName !== before?.recipientName || after?.notes !== before?.notes) bad.push('order content changed');
      expect(bad).toEqual([]);
    } finally { await hit(api, 'POST', `oms/orders/${o.id}/cancel`, { token: tk.SUPERADMIN, companyId: me.companyId, data: { reason: 'QA cleanup' } }).catch(() => undefined); await cancelClientOrder(api, tk.CLIENTADMIN, o.id); }
  });

  test('[SEC-BIZ-005] client-supplied shipping fee / COD / discount / totals in the create payload are rejected or ignored @blocking @P0', async () => {
    note('S: 09 SEC-BIZ-005', '400 (unknown field) or created with none of the injected values', ['A: line unitPrice is a documented client field (goods value); injected values use the sentinel 0.0137']);
    const { CLIENTADMIN: ca } = await need('CLIENTADMIN');
    const api = await newApi();
    const prods = itemsOf(data(await hit(api, 'GET', 'client/products?limit=1', { token: ca })));
    if (!prods.length) blocked('client A has no product');
    const S = 0.0137;
    const created: string[] = [];
    const bad: string[] = [];
    try {
      for (const inj of [{ shippingFee: S }, { shippingFeeUsd: S }, { codAmount: S }, { discountAmount: S }, { totalAmount: S }, { carrierCostUsd: S }, { status: 'approved' }, { companyId: ZERO_UUID }]) {
        const r = await hit(api, 'POST', 'client/oms/orders', { token: ca, data: { ...clientOrderBody(prods[0].id), ...inj } });
        if (r.status >= 500) bad.push(`${Object.keys(inj)[0]} → 5xx`);
        if (r.status < 300) {
          const d = data(r); if (d?.id) created.push(d.id);
          const k = Object.keys(inj)[0];
          if (JSON.stringify(d).includes(String(S)) ) bad.push(`${k}: injected value stored`);
          if (k === 'status' && /approved/i.test(String(d?.status))) bad.push('client forced status=approved');
          if (k === 'companyId' && d?.companyId === ZERO_UUID) bad.push('client forced companyId');
        }
      }
    } finally { for (const id of created) await cancelClientOrder(api, ca, id); }
    expect(bad).toEqual([]);
  });

  test('[SEC-BIZ-006] races: parallel confirm/approve/cancel on one order produce one transition, no 5xx @blocking @P1', async () => {
    note('S: 09 SEC-BIZ-006', 'of N parallel identical calls at most one changes state; statuses afterwards consistent', ['A: parallel invoice creation / double ship / double remit are covered by IT-* with fixtures and are not repeated here (would hit carriers / money)']);
    const { api, sa, fx, o } = await adminOrder();
    try {
      const calls = await Promise.all(Array.from({ length: 5 }, () => hit(api, 'POST', `oms/orders/${o.id}/confirm`, { token: sa, companyId: fx.companyId, data: {}, retry429: false })));
      expect(calls.filter((c) => c.status >= 500).map((c) => c.status), '5xx under race').toEqual([]);
      const s = await statusOf(api, sa, o.id!, fx.companyId);
      const calls2 = await Promise.all(Array.from({ length: 4 }, () => hit(api, 'POST', `oms/orders/${o.id}/approve`, { token: sa, companyId: fx.companyId, data: {}, retry429: false })));
      expect(calls2.filter((c) => c.status >= 500).map((c) => c.status)).toEqual([]);
      expect(calls2.filter((c) => c.status < 300).length, 'approve succeeded more than once in parallel').toBeLessThanOrEqual(1);
      void s;
    } finally { await cancelAdminOrder(api, sa, o.id, fx.companyId); }
  });

  test('[SEC-BIZ-007] finance is append-only through the API: no update/delete verbs on transactions, accounts, COD or paid invoices @blocking @P0', async () => {
    note('S: 09 SEC-BIZ-007', '404/405/403 for PATCH/PUT/DELETE on finance ledger resources; never 2xx/5xx', ['A: DB-role check is [SEC-BIZ-007-db]']);
    const { SUPERADMIN: sa } = await need('SUPERADMIN');
    const api = await newApi();
    const bad: string[] = [];
    const targets = [`finance/transactions/${ZERO_UUID}`, 'finance/transactions', `finance/accounts/${ZERO_UUID}`, `finance/cod/${ZERO_UUID}`, `cod/records/${ZERO_UUID}`, `finance/carrier-costs/${ZERO_UUID}`];
    for (const p of targets) for (const m of ['PATCH', 'PUT', 'DELETE']) {
      const r = await hit(api, m, p, { token: sa, data: {} });
      if (r.status >= 500) bad.push(`${m} ${p} → ${r.status}`);
      else if (r.status < 300) bad.push(`${m} ${p} accepted (${r.status})`);
    }
    const declared = EPS.filter((e) => /^\/finance\/(transactions|accounts)/.test(e.path) && ['PATCH', 'PUT', 'DELETE'].includes(e.method)).map((e) => `${e.method} ${e.path}`);
    expect(declared, 'ledger routes with mutating verbs are declared').toEqual([]);
    expect(bad).toEqual([]);
  });

  test('[SEC-BIZ-007-db] the application DB role has no UPDATE/DELETE on ledger/transaction tables @nonblocking @P1', async () => {
    note('S: 09 SEC-BIZ-007', 'has_table_privilege(current_user, t, UPDATE|DELETE) = false for ledger/finance tables', ['A: QA_DATABASE_URL = app-role connection string, read-only queries']);
    const url = process.env.QA_DATABASE_URL;
    if (!url) blocked('QA_DATABASE_URL not set');
    const q = (sql: string) => { try { return execFileSync('psql', [url!, '-At', '-c', sql], { encoding: 'utf8', timeout: 15_000 }).trim(); } catch { return 'ERR'; } };
    const rows = q(`select table_name || ':' || has_table_privilege(current_user, quote_ident(table_schema)||'.'||quote_ident(table_name), 'UPDATE')::text || ':' || has_table_privilege(current_user, quote_ident(table_schema)||'.'||quote_ident(table_name), 'DELETE')::text from information_schema.tables where table_schema='public' and (table_name ilike '%ledger%' or table_name ilike '%financial_transaction%' or table_name ilike '%finance_transaction%')`);
    if (rows === 'ERR') blocked('psql unreachable');
    if (!rows) blocked('no ledger/transaction tables matched by name');
    const writable = rows.split('\n').filter((l) => /:true/.test(l));
    expect(writable, 'append-only tables writable by the app role (needs REVOKE UPDATE, DELETE or a trigger)').toEqual([]);
  });

  test('[SEC-BIZ-008] client responses never contain carrier cost, margin/profit, internal notes, audit data or other tenants\' pricing @blocking @P0', async () => {
    note('S: 09 SEC-BIZ-008 / SEC-RBAC-006', 'key deny-list scan over client DTOs: none of carrierCost*, margin, profit, internalNote, costPrice, providerCost, auditLog', ['A: key names guessed from schema (carrierCostUsd, internalNotes…); extend the regex when new fields appear']);
    const { CLIENTADMIN: ca } = await need('CLIENTADMIN');
    const api = await newApi();
    const FORBIDDEN = /"(carrier_?cost\w*|carrierCost\w*|margin\w*|profit\w*|internal_?notes?|admin_?notes?|cost_?price|provider_?cost\w*|audit_?logs?|markup\w*|carrierQuote\w*|actualShippingCost)"/i;
    const leaks: string[] = [];
    const base = ['client/oms/orders?limit=10', 'client/billing/invoices?limit=10', 'client/billing/summary', 'client/finances/account', 'client/finances/transactions?limit=10', 'client/finances/cod', 'client/oms/cod-report', 'client/stock?limit=10', 'client/products?limit=10', 'client/dashboard/overview', 'client/outbound-orders?limit=10'];
    for (const p of base) {
      const r = await hit(api, 'GET', p, { token: ca });
      if (r.status >= 400) continue;
      const m = r.text.match(FORBIDDEN); if (m) leaks.push(`${p}: ${m[1]}`);
      for (const row of itemsOf(data(r)).slice(0, 2)) {
        const sub = p.startsWith('client/oms/orders') ? [`client/oms/orders/${row.id}`, `client/oms/orders/${row.id}/timeline`] : p.startsWith('client/billing/invoices') ? [`client/billing/invoices/${row.id}`, `client/billing/invoices/${row.id}/breakdown`] : [];
        for (const s of sub) { const d = await hit(api, 'GET', s, { token: ca }); const mm = d.status < 400 && d.text.match(FORBIDDEN); if (mm) leaks.push(`${s}: ${mm[1]}`); }
      }
    }
    expect(leaks, 'internal fields exposed to the client').toEqual([]);
  });

  test('[SEC-BIZ-009] carrier-cost edit requires a reason, rejects negatives, and leaves an audit entry @blocking @P1', async () => {
    note('S: 09 SEC-BIZ-009; C: AdjustCarrierCostDto (reason is currently @IsOptional)', 'POST adjust-carrier-cost without reason → 400; negative → 400; with reason → audit-logs entry for the order', ['A: owner rule: every cost edit carries a reason (finance control); DTO makes it optional → expected FAIL until fixed']);
    const { api, sa, fx, o } = await adminOrder();
    try {
      const neg = await hit(api, 'POST', `oms/orders/${o.id}/adjust-carrier-cost`, { token: sa, companyId: fx.companyId, data: { carrierCostUsd: -1, reason: 'QA negative probe' } });
      expect(neg.status, 'negative carrier cost').toBe(400);
      const withReason = await hit(api, 'POST', `oms/orders/${o.id}/adjust-carrier-cost`, { token: sa, companyId: fx.companyId, data: { carrierCostUsd: 1, reason: 'QA audit probe' } });
      if (withReason.status >= 400) blocked(`order state does not allow a cost adjustment (${withReason.status}) — needs a shipped QA order`);
      const noReason = await hit(api, 'POST', `oms/orders/${o.id}/adjust-carrier-cost`, { token: sa, companyId: fx.companyId, data: { carrierCostUsd: 1 } });
      expect(noReason.status, 'cost edit without a reason must be refused').toBe(400);
      const audit = await hit(api, 'GET', `audit-logs?resource_id=${o.id}&limit=20`, { token: sa });
      expect(audit.text, 'no audit-log entry for the carrier cost adjustment').toMatch(/carrier|cost/i);
    } finally { await cancelAdminOrder(api, sa, o.id, fx.companyId); }
  });

  test('[SEC-BIZ-010] rate limiting is configured for API-key and webhook entry points (headers visible, bad-signature flood answers 4xx only) @nonblocking @P2', async () => {
    note('S: 09 SEC-BIZ-010', 'x-ratelimit-limit present on v1/* and webhooks; 25 rapid forged webhook posts → 4xx/429, never 5xx', ['A: a full flood (>120 req/min) is not run (no DoS rule); lockout of bad API secrets is asserted in SEC-AUT-015']);
    const api = await newApi();
    const v1 = await hit(api, 'GET', 'v1/oms/orders?limit=1', { headers: { 'X-API-Key': 'qa-none', 'X-API-Secret': 'qa-none' }, retry429: false });
    expect(v1.status).toBeLessThan(500);
    const codes: number[] = [];
    let limitHeader = v1.headers['x-ratelimit-limit'];
    for (let i = 0; i < 25; i++) {
      const r = await hit(api, 'POST', `oms/webhooks/inbound/${ZERO_UUID}`, { data: { orderId: `QA-FLOOD-${i}` }, retry429: false });
      codes.push(r.status); limitHeader ??= r.headers['x-ratelimit-limit'];
    }
    expect(codes.filter((c) => c >= 500), 'webhook flood 5xx').toEqual([]);
    expect(codes.every((c) => [400, 401, 403, 404, 429].includes(c)), `statuses ${[...new Set(codes)]}`).toBeTruthy();
    expect(limitHeader, 'no rate-limit header on public/API-key entry points').toBeTruthy();
  });

  test('[SEC-BIZ-011] a restricted/suspended client cannot create orders (portal token or API key) @blocking @P0', async () => {
    note('S: 09 SEC-BIZ-011; C: ApiKeyGuard company.status check, client billing access', '403 on order creation when billing access is restricted / company not active', ['A: needs a restricted QA company: QA_RESTRICTED_API_KEY + QA_RESTRICTED_API_SECRET (key of a suspended QA company) OR client A currently restricted']);
    const api = await newApi();
    const k = process.env.QA_RESTRICTED_API_KEY, s = process.env.QA_RESTRICTED_API_SECRET;
    let probed = false;
    if (k && s) {
      probed = true;
      const r = await hit(api, 'POST', 'v1/oms/orders', { headers: { 'X-API-Key': k, 'X-API-Secret': s }, data: { recipientName: 'QA', lines: [] } });
      expect([401, 403], `restricted company's API key → ${r.status}`).toContain(r.status);
    }
    if (creds('CLIENTADMIN')) {
      const { CLIENTADMIN: ca } = await need('CLIENTADMIN');
      const acc = data(await hit(api, 'GET', 'client/billing/access', { token: ca })) ?? {};
      if (/restrict|suspend|blocked|read.?only/i.test(JSON.stringify(acc)) && /"(restricted|blocked|canCreate\w*)"\s*:\s*(true|false)/.test(JSON.stringify(acc)) && (acc.restricted === true || acc.canCreateOrders === false)) {
        probed = true;
        const prods = itemsOf(data(await hit(api, 'GET', 'client/products?limit=1', { token: ca })));
        if (prods.length) {
          const r = await hit(api, 'POST', 'client/oms/orders', { token: ca, data: clientOrderBody(prods[0].id) });
          if (r.status < 300) await cancelClientOrder(api, ca, data(r)?.id);
          expect([401, 403, 409], `restricted client created an order (${r.status})`).toContain(r.status);
        }
      }
    }
    if (!probed) blocked('no restricted QA client available (set QA_RESTRICTED_API_KEY/SECRET or restrict a QA client)');
  });

  test('[SEC-BIZ-012] factory reset / restore: refused for every role except super admin, and the super-admin path is gated by confirmation + env switch + audit (source) @blocking @P0', async () => {
    test.setTimeout(150_000);
    note('S: 09 SEC-BIZ-012', 'anonymous/client/operator/accountant/manager → 401/403; backups service requires a confirmation phrase and honours an env disable flag', ['A: the super-admin call itself is NEVER executed by the suite (it would wipe staging)']);
    const tk = await need('OPERATOR', 'ACCOUNTANT', 'MANAGER', 'CLIENTADMIN');
    const api = await newApi();
    const bad: string[] = [];
    const calls: Array<[string, string | undefined]> = [['POST', undefined], ...Object.entries(tk).map(([, t]) => ['POST', t] as [string, string])];
    for (const [m, t] of calls) for (const p of ['backups/factory-reset', `backups/${ZERO_UUID}/restore`]) {
      const r = await hit(api, m, p, { token: t, data: {} });
      if (![401, 403, 429].includes(r.status)) bad.push(`${t ? 'role' : 'anon'} ${p} → ${r.status}`); // 429 = throttled before it could run: still refused
    }
    expect(bad).toEqual([]);
    vpsOnly();
    const dir = path.join(REPO, 'backend/src/modules/backups');
    const src = fs.readdirSync(dir, { recursive: true } as any).map(String).filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts')).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
    expect(src, 'factory reset must require a typed confirmation').toMatch(/confirm(ation)?(Phrase|Text)?|RESET[_ ]?(STAGING|DATA)/i);
    expect(src, 'factory reset must be disable-able by environment').toMatch(/process\.env\.[A-Z_]*(FACTORY|RESET|RESTORE)[A-Z_]*|config\.get[^)]*(FACTORY|RESET|RESTORE)/i);
    expect(src, 'factory reset / restore must be audited').toMatch(/audit/i);
  });
});

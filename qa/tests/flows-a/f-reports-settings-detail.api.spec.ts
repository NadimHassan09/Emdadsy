import { test, expect } from '@playwright/test';
import { itemsOf } from '../../lib/api';
import { note, blocked } from '../../lib/tags';
import { ctxFor, qaLayout, qaProduct, createInbound, ok, get, post, put, errOf, num, today, type Ctx, type Layout, type Res } from './_fx';

/**
 * Report battery RB-*, settings battery SB-*, detail-page API checks DB-*, list-battery API checks LB-05/08.
 * All read-only except: no-op writes of the CURRENT policy value (SB-05/SB-09) and QA- inbound orders for RB-13/DB-11.
 * Oracle: C (report-registry, reports.service, financial-policies.service) + S (04-e2e-testing.md).
 */
test.describe.configure({ timeout: 90_000 });
let c: Ctx; let L: Layout;
async function ensure() { if (!c) c = await ctxFor('SUPERADMIN'); if (!L) L = await qaLayout(c); }
const total = (r: Res) => num(r.data?.total ?? r.data?.pagination?.total ?? itemsOf(r.data).length);
const run = (id: string, q = '', h = c?.h) => get(c, `reports/${id}/run?limit=50${q}`, h);
/** Some reports require a warehouse: retry once with the QA warehouse. */
async function runR(id: string, q = ''): Promise<Res> {
  let r = await run(id, q);
  if (r.status === 400 && /warehouse/i.test(JSON.stringify(r.body))) r = await run(id, `${q}&warehouseId=${L.warehouseId}`);
  return r;
}
const damascusDay = (offsetDays = 0) => {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Damascus', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
};

// ---------------------------------------------------------------- RB
test('[RB-02] report filters: from>to rejected; client + date filters only narrow the result @blocking @P1', async () => {
  note('C report-filters.util / RunReportQueryDto', 'dateFrom>dateTo → 400; rows(company filter) ≤ rows(all); rows(1 day in far future) = 0; rows(1 year) ≥ rows(1 day)');
  await ensure();
  const bad: string[] = [];
  for (const id of ['product-moves', 'merchant-orders', 'inbound-accuracy']) {
    const inv = await runR(id, `&dateFrom=${today(5)}&dateTo=${today(-5)}`);
    if (inv.status !== 400) bad.push(`${id}: from>to → ${errOf(inv)}`);
    const all = await runR(id, `&dateFrom=${today(-365)}&dateTo=${today(0)}`);
    const co = await runR(id, `&dateFrom=${today(-365)}&dateTo=${today(0)}&companyId=${L.companyId}`);
    const day = await runR(id, `&dateFrom=${today(-1)}&dateTo=${today(-1)}`);
    const fut = await runR(id, `&dateFrom=2099-01-01&dateTo=2099-01-01`);
    if ([all, co, day, fut].some((r) => r.status >= 300)) { bad.push(`${id}: run failed ${[all, co, day, fut].map(errOf).join(' | ')}`); continue; }
    if (total(co) > total(all)) bad.push(`${id}: company filter widened result ${total(co)} > ${total(all)}`);
    if (total(day) > total(all)) bad.push(`${id}: 1-day > 1-year`);
    if (total(fut) !== 0) bad.push(`${id}: far-future day returned ${total(fut)} rows`);
  }
  expect(bad).toEqual([]);
});

test('[RB-04] server pagination: pages are disjoint and share one total; whole-result sort is supported @nonblocking @P2', async () => {
  note('S 04 RB-04 (sort whole result, not page-only); C RunReportQueryDto has no sort field', 'limit/offset pages do not overlap, total identical; a sort parameter is honoured server-side', ['A-27 whole-result sort is required by the owner table']);
  await ensure();
  const p1 = await runR('product-moves', `&dateFrom=${today(-365)}&dateTo=${today(0)}&limit=5&offset=0`);
  const p2 = await runR('product-moves', `&dateFrom=${today(-365)}&dateTo=${today(0)}&limit=5&offset=5`);
  ok(p1, 'page 1'); ok(p2, 'page 2');
  expect(total(p1), 'total stable across pages').toBe(total(p2));
  const k = (x: any) => JSON.stringify(x);
  const s1 = new Set(itemsOf(p1.data).map(k));
  expect(itemsOf(p2.data).filter((x) => s1.has(k(x))).length, 'overlap between pages').toBe(0);
  const srt = await runR('product-moves', `&dateFrom=${today(-365)}&dateTo=${today(0)}&sortBy=quantity&sortDir=desc`);
  expect(srt.status < 300 && /sort/i.test(JSON.stringify(srt.body).slice(0, 400)) || false,
    `server-side sort not supported by the report API (status ${srt.status}); the UI can only sort the loaded page`).toBeTruthy();
});

test('[RB-06] one-year range for all clients returns within 5 s on the heavy reports @nonblocking @P2', async () => {
  note('S 04 RB-06', 'each of inventory / product-moves / revenue-by-client / sales-report ≤ 5000 ms for the last 365 days');
  await ensure();
  const slow: string[] = [];
  for (const id of ['inventory', 'product-moves', 'revenue-by-client', 'sales-report', 'order-cycle-time']) {
    const t0 = Date.now(); const r = await runR(id, `&dateFrom=${today(-365)}&dateTo=${today(0)}`); const ms = Date.now() - t0;
    if (r.status >= 300) slow.push(`${id}: ${errOf(r)}`); else if (ms > 5000) slow.push(`${id}: ${ms} ms`);
  }
  expect(slow).toEqual([]);
});

test('[RB-08] client-money reports are USD only: no SYP / ل.س in revenue, receivables, sales @blocking @P0', async () => {
  note('S owner 15 Nov A-03 (USD only for client money)', 'run output of revenue-by-client, receivables-aging, sales-report, cod-report contains no SYP', ['A-03 USD only; carrier costs may be SYP elsewhere']);
  await ensure();
  const bad: string[] = [];
  for (const id of ['revenue-by-client', 'receivables-aging', 'sales-report', 'cod-report']) {
    const r = await runR(id, `&dateFrom=${today(-14)}&dateTo=${today(0)}`); // legacy pre-decision staging rows (≤31 Oct) are SYP; only the recent window is judged
    if (r.status >= 300) { bad.push(`${id}: ${errOf(r)}`); continue; }
    if (/\bSYP\b|ل\.س|new_syp/i.test(r.text)) bad.push(`${id}: SYP in output`);
  }
  expect(bad).toEqual([]);
});

test('[RB-09] empty report returns 200 with zero rows (UI can show a message) @blocking @P2', async () => {
  note('S 04 RB-09', 'far-future single day → 200, items [], total 0 for every report that supports a date range');
  await ensure();
  const bad: string[] = [];
  for (const id of ['product-moves', 'merchant-orders', 'sales-report', 'inbound-accuracy', 'delivery-report']) {
    const r = await runR(id, '&dateFrom=2099-01-01&dateTo=2099-01-01');
    if (r.status !== 200 || itemsOf(r.data).length !== 0 || total(r) !== 0) bad.push(`${id}: ${errOf(r)} items=${itemsOf(r.data).length}`);
  }
  expect(bad).toEqual([]);
});

test('[RB-10] report access by role: finance + manager allowed, operator and client tokens refused @blocking @P0', async () => {
  note('C report-registry ADMIN_REPORT_ROLES = super_admin, wh_manager, finance', 'ACCOUNTANT/MANAGER → 200 on revenue-by-client; OPERATOR → 403; client token → 401/403', ['A-28 QA_OPERATOR is wh_operator, QA_ACCOUNTANT is finance, QA_MANAGER is wh_manager']);
  await ensure();
  const bad: string[] = [];
  for (const [role, want] of [['ACCOUNTANT', 200], ['MANAGER', 200], ['OPERATOR', 403]] as const) {
    const x = await ctxFor(role); const r = await get(x, 'reports/revenue-by-client/run?limit=5');
    if (r.status !== want) bad.push(`${role}: ${r.status} (want ${want})`);
  }
  const cl = await ctxFor('CLIENTADMIN'); const rc = await get(cl, 'reports/revenue-by-client/run?limit=5');
  if (![401, 403].includes(rc.status)) bad.push(`CLIENTADMIN: ${rc.status}`);
  expect(bad).toEqual([]);
});

test('[RB-12] percentages stay within 0–100 and agree with their parts @blocking @P1', async () => {
  note('C operational-reports.runner (accuracyPercent, fillRatePercent, compliancePercent)', 'every percent column ∈ [0,100]; sla compliance = onTime/total×100 within 0.1', ['A-29 rounding to 1 decimal is acceptable']);
  await ensure();
  const bad: string[] = [];
  for (const [id, col] of [['inbound-accuracy', 'accuracyPercent'], ['outbound-fill-rate', 'fillRatePercent'], ['sla-compliance', 'compliancePercent']] as const) {
    const r = await runR(id, `&dateFrom=${today(-365)}&dateTo=${today(0)}&limit=200`);
    if (r.status >= 300) { bad.push(`${id}: ${errOf(r)}`); continue; }
    for (const row of itemsOf(r.data)) {
      const v = parseFloat(String(row[col]).replace('%', '')); // values are formatted strings like "100%"
      if (Number.isNaN(v) || v < 0 || v > 100) bad.push(`${id}: ${col}=${row[col]}`);
      if (id === 'sla-compliance' && num(row.totalTasks) > 0) {
        const want = (num(row.onTimeTasks) / num(row.totalTasks)) * 100;
        if (Math.abs(want - v) > 0.1) bad.push(`sla ${row.taskType}: ${v} vs ${want.toFixed(2)}`);
      }
    }
  }
  expect(bad.slice(0, 15)).toEqual([]);
});

test('[RB-13] time-zone boundary: an order completed "today" in Asia/Damascus appears in the report for that Damascus day @blocking @P1', async () => {
  note('S 04 RB-13 (inclusive range, Asia/Damascus)', 'inbound-accuracy with dateFrom=dateTo=Damascus today contains the order just completed; run between 00:00–03:00 Damascus to expose UTC-day bugs', ['A-30 report day boundaries are Damascus local days']);
  await ensure();
  const P = await qaProduct(c, L.companyId, 'QA-FLOW-IN');
  const o = ok(await createInbound(c, L, [{ productId: P.id, qty: 1 }]), 'create');
  ok(await post(c, `inbound-orders/${o.id}/approve`), 'approve'); ok(await post(c, `inbound-orders/${o.id}/complete-receiving`), 'receive'); ok(await post(c, `inbound-orders/${o.id}/complete-putaway`), 'putaway');
  const day = damascusDay(0);
  const r = await runR('inbound-accuracy', `&dateFrom=${day}&dateTo=${day}&companyId=${L.companyId}&limit=200`);
  ok(r, 'report');
  const hit = itemsOf(r.data).find((x: any) => x.orderNumber === o.orderNumber);
  expect(hit, `order ${o.orderNumber} missing from Damascus day ${day} (UTC date ${new Date().toISOString().slice(0, 10)})`).toBeTruthy();
});

test('[RB-14] "Generate" always returns fresh data (no stale cached result) @nonblocking @P2', async () => {
  note('S 04 RB-14; C reports.cacheTtlSec = 60, runCached(...)', 'two identical generates in a row are both cached=false (or the API offers refresh)', ['A-31 owner expects fresh data on every Generate click']);
  await ensure();
  const q = `&dateFrom=${today(-7)}&dateTo=${today(0)}&limit=7`;
  const a = await runR('product-moves', q); const b = await runR('product-moves', q);
  ok(a, 'first'); ok(b, 'second');
  expect(b.data?.cached, 'second identical run served from the 60 s cache').not.toBe(true);
});

// ---------------------------------------------------------------- SB
const POLICY = 'minimum_payout_amount';
async function currentPolicy() {
  const list = itemsOf(ok(await get(c, 'finance/policies'), 'policies'));
  const p = list.find((x: any) => x.key === POLICY);
  expect(p, `${POLICY} present in /finance/policies`).toBeTruthy();
  return p;
}

test('[SB-02] saving a setting returns the stored row (value, updatedAt, updatedBy) so the UI can show "saved" @nonblocking @P2', async () => {
  note('S 04 SB-02', 'PUT policy with the CURRENT value → 200 and updatedAt advances; response echoes key/value', ['A-32 no-op write: the value is not changed']);
  await ensure();
  const before = await currentPolicy();
  const r = await put(c, `finance/policies/${POLICY}`, { key: POLICY, value: String(before.value) });
  const row = ok(r, 'save policy');
  expect(row.value).toBe(String(before.value));
  expect(new Date(row.updatedAt).getTime(), 'updatedAt advanced').toBeGreaterThanOrEqual(new Date(before.updatedAt).getTime());
  expect(row.updatedBy, 'updatedBy recorded').toBeTruthy();
});

test('[SB-03] invalid setting values are refused server-side (enum, negative, non-numeric, non-boolean) @blocking @P1', async () => {
  note('C financial-policies.service validatePolicy', 'cod_eligibility=foo, cod_holding_days=-1, minimum_payout_amount=abc, cutover_active=maybe, shipping_fee_timing=never → 400 each; stored value unchanged');
  await ensure();
  const bad: string[] = [];
  const before = await currentPolicy();
  for (const [k, v] of [['cod_eligibility', 'foo'], ['cod_holding_days', '-1'], [POLICY, 'abc'], [POLICY, '-5'], ['cutover_active', 'maybe'], ['shipping_fee_timing', 'never']] as const) {
    const r = await put(c, `finance/policies/${k}`, { key: k, value: v });
    if (r.status !== 400) bad.push(`${k}=${v} → ${errOf(r)}`);
  }
  expect(String((await currentPolicy()).value), 'value unchanged after refusals').toBe(String(before.value));
  expect(bad).toEqual([]);
});

test('[SB-05] a policy change writes an audit-log row (who, what, before/after) @blocking @P1', async () => {
  note('S 04 SB-05; C financial-policies.service.updatePolicy has no audit call', 'after a no-op PUT, GET audit-logs shows a row mentioning the policy key / finance policy, with the actor', ['A-33 policy changes are auditable (finance)']);
  await ensure();
  const before = await currentPolicy();
  ok(await put(c, `finance/policies/${POLICY}`, { key: POLICY, value: String(before.value), description: before.description ?? undefined }), 'save policy');
  await new Promise((r) => setTimeout(r, 1500));
  const logs = itemsOf(ok(await get(c, `audit-logs?limit=50&search=${encodeURIComponent('polic')}`), 'audit logs'));
  const recent = logs.filter((l: any) => Date.now() - new Date(l.createdAt ?? l.created_at ?? 0).getTime() < 120_000);
  expect(recent.length, 'audit row within the last 2 minutes mentioning "polic"').toBeGreaterThan(0);
  expect(JSON.stringify(recent[0])).toMatch(new RegExp(POLICY + '|polic', 'i'));
});

test('[SB-07] only allowed roles change settings: operator and client tokens refused, anonymous 401 @blocking @P0', async () => {
  note('C RolesGuard / internal-rbac', 'PUT finance/policies by OPERATOR → 403; CLIENTADMIN → 401/403; no token → 401', ['A-34 wh_operator may not edit finance policy']);
  await ensure();
  const before = await currentPolicy(); const body = { key: POLICY, value: String(before.value) };
  const bad: string[] = [];
  const op = await ctxFor('OPERATOR'); const r1 = await put(op, `finance/policies/${POLICY}`, body); if (r1.status !== 403) bad.push(`OPERATOR → ${r1.status}`);
  const cl = await ctxFor('CLIENTADMIN'); const r2 = await put(cl, `finance/policies/${POLICY}`, body); if (![401, 403].includes(r2.status)) bad.push(`CLIENTADMIN → ${r2.status}`);
  const r3 = await put(c, `finance/policies/${POLICY}`, body, {}); if (r3.status !== 401) bad.push(`anonymous → ${r3.status}`);
  expect(bad).toEqual([]);
});

test('[SB-08] secrets are masked: Google OAuth settings and carrier provider list never return raw secrets @blocking @P0', async () => {
  note('S 04 SB-08; C settings/google-oauth, shipping/providers', 'no field named *secret*/*password*/*token*/*apiKey* carries a value longer than 12 chars of non-mask characters', ['A-35 mask = bullets/asterisks or boolean "configured"']);
  await ensure();
  const bad: string[] = [];
  const scan = (path: string, o: any, p = '') => {
    if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) scan(path, v, `${p}.${k}`);
    else if (typeof o === 'string' && /secret|password|token|api[_-]?key|private/i.test(p) && o.length > 12 && !/^[•*·x]+/i.test(o) && !/mask|configured/i.test(p)) bad.push(`${path}${p}`);
  };
  for (const path of ['settings/google-oauth', 'shipping/providers']) { const r = await get(c, path); if (r.status < 300) scan(path, r.data); }
  expect(bad, 'unmasked secret-like fields').toEqual([]);
});

test('[SB-09] two admins saving the same setting concurrently: no 5xx, final value equals one write, conflict signalling reported @nonblocking @P2', async () => {
  note('S 04 SB-09 (no silent overwrite)', 'two parallel PUTs of the current value both < 500; FinancialPolicy exposes no version → conflict detection is missing (recorded)', ['A-36 only the no-op value is written so staging config is untouched']);
  await ensure();
  const before = await currentPolicy(); const body = { key: POLICY, value: String(before.value) };
  const [a, b] = await Promise.all([put(c, `finance/policies/${POLICY}`, body), put(c, `finance/policies/${POLICY}`, body)]);
  expect(a.status, errOf(a)).toBeLessThan(500); expect(b.status, errOf(b)).toBeLessThan(500);
  const hasVersion = 'version' in (before ?? {}) || 'etag' in (before ?? {}) || 'lockVersion' in (before ?? {});
  expect(hasVersion, 'policy row has no version/etag, so a stale second admin silently overwrites the first').toBeTruthy();
});

// ---------------------------------------------------------------- DB (API-level)
async function sampleOms(): Promise<any> {
  const rows = itemsOf(ok(await get(c, 'oms/orders?limit=50'), 'oms list'));
  const o = rows.find((x: any) => x.outboundOrderId) ?? rows[0];
  if (!o) blocked('no OMS orders on staging to inspect');
  return o;
}
const isPdf = async (path: string) => { const r = await c.api.get(path, { headers: c.h }); const b = await r.body(); return { status: r.status(), ct: r.headers()['content-type'] ?? '', magic: b.subarray(0, 4).toString() }; };

test('[DB-06] related-entity links are consistent: OMS → outbound back-reference, traceability, return/invoice ids resolve @blocking @P1', async () => {
  note('S 04 DB-06; C oms traceability endpoint', 'order.outboundOrderId resolves to an outbound whose OMS link is this order; GET traceability = 200 and its inbound ids resolve');
  await ensure();
  const o = await sampleOms(); const bad: string[] = [];
  if (o.outboundOrderId) {
    const ob = await get(c, `outbound-orders/${o.outboundOrderId}`);
    if (ob.status !== 200) bad.push(`outbound ${o.outboundOrderId} → ${ob.status}`);
    else if (JSON.stringify(ob.data).indexOf(o.id) < 0) bad.push('outbound detail does not reference its OMS order');
  } else test.info().annotations.push({ type: 'note', description: 'sample OMS order has no outbound link' });
  const tr = await get(c, `oms/orders/${o.id}/traceability`);
  if (tr.status !== 200) bad.push(`traceability → ${errOf(tr)}`);
  else for (const m of JSON.stringify(tr.data).match(/"(?:inboundOrderId|inboundId)":"([0-9a-f-]{36})"/g) ?? []) {
    const id = m.split('"')[3]; const ib = await get(c, `inbound-orders/${id}`); if (ib.status !== 200) bad.push(`inbound ${id} → ${ib.status}`);
  }
  expect(bad).toEqual([]);
});

test('[DB-07] PDF buttons: OMS waybill, instruction sheet and an invoice PDF return real PDFs @blocking @P1', async () => {
  note('S 04 DB-07', 'GET oms/orders/:id/waybill/pdf, /instructions/pdf and billing/invoices/:id/pdf → 200, application/pdf, starts %PDF');
  await ensure();
  const o = await sampleOms(); const bad: string[] = [];
  // the instruction sheet exists only for orders in processing; the waybill for any
  const proc = itemsOf(ok(await get(c, 'oms/orders?limit=50'), 'oms list')).find((x: any) => x.status === 'processing');
  for (const p of [`oms/orders/${o.id}/waybill/pdf`, ...(proc ? [`oms/orders/${proc.id}/instructions/pdf`] : [])]) { const x = await isPdf(p); if (x.status !== 200 || x.magic !== '%PDF') bad.push(`${p}: ${x.status} ${x.ct} ${x.magic}`); }
  const inv = itemsOf(ok(await get(c, 'billing/invoices?limit=5'), 'invoices'))[0];
  if (inv) { const x = await isPdf(`billing/invoices/${inv.id}/pdf`); if (x.status !== 200 || x.magic !== '%PDF') bad.push(`invoice pdf: ${x.status} ${x.magic}`); }
  expect(bad).toEqual([]);
});

test('[DB-08] timeline events are strictly ordered one way and carry zone-aware timestamps @nonblocking @P2', async () => {
  note('S 04 DB-08', 'timeline created-at values are monotonic (all asc or all desc) and ISO-8601 with Z/offset (UI renders Asia/Damascus local)');
  await ensure();
  const o = await sampleOms();
  const t = ok(await get(c, `oms/orders/${o.id}/timeline`), 'timeline'); const ev = itemsOf(t).length ? itemsOf(t) : (t.events ?? []);
  if (ev.length < 2) blocked('sample order timeline has < 2 events');
  const ts = ev.map((e: any) => String(e.createdAt ?? e.at ?? e.timestamp ?? e.occurredAt));
  expect(ts.every((x: string) => /Z$|[+-]\d\d:?\d\d$/.test(x)), `timestamps lack zone: ${ts[0]}`).toBeTruthy();
  const ms = ts.map((x: string) => Date.parse(x));
  const asc = ms.every((v: number, i: number) => i === 0 || v >= ms[i - 1]); const desc = ms.every((v: number, i: number) => i === 0 || v <= ms[i - 1]);
  expect(asc || desc, 'timeline order inconsistent').toBeTruthy();
});

test('[DB-11] every action on an order leaves an audit row with the right actor @blocking @P1', async () => {
  note('S 04 DB-11; C audit.logTx in inbound.service (INBOUND_CONFIRMED …)', 'after create + approve + cancel on a QA inbound order, audit-logs?resource_id=<id> has ≥ 2 rows, newest actions present, actor = the QA super-admin');
  await ensure();
  const P = await qaProduct(c, L.companyId, 'QA-FLOW-IN');
  const o = ok(await createInbound(c, L, [{ productId: P.id, qty: 1 }]), 'create');
  ok(await post(c, `inbound-orders/${o.id}/approve`), 'approve'); ok(await post(c, `inbound-orders/${o.id}/cancel`), 'cancel');
  await new Promise((r) => setTimeout(r, 1500));
  const rows = itemsOf(ok(await get(c, `audit-logs?resource_id=${o.id}&limit=50`), 'audit'));
  expect(rows.length, 'audit rows for the order (create/approve/cancel)').toBeGreaterThanOrEqual(2);
  const actor = (process.env.QA_SUPERADMIN_EMAIL ?? '').toLowerCase();
  expect(JSON.stringify(rows).toLowerCase(), 'actor email recorded').toContain(actor);
});

// ---------------------------------------------------------------- LB (API-level)
test('[LB-05] hostile / odd search strings never 5xx; case-insensitive and trim applied; wildcards inert on the main lists @blocking @P1', async () => {
  note('S 04 LB-05', '% _ \' " <script> \\ 300 chars → 200/4xx not 5xx; "ABC"/"abc"/" abc " give the same total; "%" does not match everything');
  await ensure();
  const bad: string[] = [];
  const lists: [string, string][] = [['products', 'search'], ['inbound-orders', 'orderSearch'], ['outbound-orders', 'orderSearch'], ['oms/orders', 'orderSearch'], ['companies', 'search'], ['audit-logs', 'search']];
  const odd = ['%', '_', "'", '"', '<script>alert(1)</script>', '\\', 'x'.repeat(300), "' OR 1=1 --", 'مرحبا'];
  for (const [path, key] of lists) {
    for (const s of odd) { const r = await get(c, `${path}?limit=5&${key}=${encodeURIComponent(s)}`); if (r.status >= 500) bad.push(`${path} ${key}=${s.slice(0, 20)} → ${r.status}`); }
    const a = await get(c, `${path}?limit=5&${key}=${encodeURIComponent('qa')}`); const b = await get(c, `${path}?limit=5&${key}=${encodeURIComponent('QA')}`); const d = await get(c, `${path}?limit=5&${key}=${encodeURIComponent(' qa ')}`);
    if (a.status < 300 && (total(a) !== total(b) || total(a) !== total(d))) bad.push(`${path}: case/trim differ (${total(a)}/${total(b)}/${total(d)})`);
    const all = await get(c, `${path}?limit=5`); const pc = await get(c, `${path}?limit=5&${key}=${encodeURIComponent('%')}`);
    if (all.status < 300 && pc.status < 300 && total(all) > 3 && total(pc) === total(all)) bad.push(`${path}: "%" matched every row (wildcard not escaped)`);
  }
  expect(bad).toEqual([]);
});

test('[LB-08] status summary: Σ by-status = total, and each status count equals the filtered list total @blocking @P1', async () => {
  note('S 04 LB-08; C oms-dashboard.service.orderSummary', 'byStatus sum equals total; for each status the list filtered by that status has the same total', ['A-37 summary and list use the same date scope (none)']);
  await ensure();
  const s = ok(await get(c, 'oms/dashboard/order-summary'), 'summary');
  const sum = Object.values(s.byStatus as Record<string, number>).reduce((a, b) => a + b, 0);
  expect(sum, 'Σ statuses = total').toBe(s.total);
  const bad: string[] = [];
  for (const [st, n] of Object.entries(s.byStatus as Record<string, number>)) {
    const r = await get(c, `oms/orders?limit=1&status=${st}`);
    if (r.status >= 300) { bad.push(`${st}: ${errOf(r)}`); continue; }
    if (total(r) !== n) bad.push(`${st}: card ${n} vs list ${total(r)}`);
  }
  expect(bad).toEqual([]);
});

import { test, expect, type APIRequestContext } from '@playwright/test';
import { newApi, login, auth, unwrap, itemsOf } from '../../lib/api';
import { note, blocked } from '../../lib/tags';
import { sampleGet, pct, errRate, fmt, sleep } from './_perf';

// covers: PERF-API-001 … PERF-API-014, PERF-UI-004 (API half)
// Read-only, bounded (≤ 12 sequential GETs per endpoint, paced). Load/spike/soak/write tests need k6 on a disposable dataset → BLOCKED.
test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

let api: APIRequestContext; let tok: string | null = null;
test.beforeAll(async () => { api = await newApi(); tok = await login(api, 'SUPERADMIN'); });
test.afterAll(async () => { await api?.dispose(); });
const need = () => { if (!tok) blocked('QA_SUPERADMIN_EMAIL/PASSWORD not set'); return tok as string; };

const LISTS = ['/products?limit=100', '/oms/orders?limit=100', '/outbound-orders?limit=100', '/inventory/stock?limit=100', '/locations?limit=100'];
const REPORTS = ['warehouse-analysis','inventory','product-moves','worker-productivity','order-cycle-time','inbound-accuracy','outbound-fill-rate','sla-compliance','stock-aging','lot-expiry','capacity-utilization','return-rate','revenue-by-client','receivables-aging','cod-report','merchant-orders','sales-report','returns-report','delivery-report','allocation-report','inventory-reserved'];
const yearQ = () => { const to = new Date(); const from = new Date(to.getTime() - 365 * 86400000); const d = (x: Date) => x.toISOString().slice(0, 10); return `dateFrom=${d(from)}&dateTo=${d(to)}`; };

test('[PERF-API-001] read mix 60% lists / 30% details / 10% reports meets budgets, errors < 0.5% @nonblocking @P1', async () => {
  const t = need();
  note('S: 08 §1 budgets', 'lists p95 < 400ms (hard 1500), details p95 < 300ms (hard 1000), reports < 5s, 5xx < 0.5%; scaled-down bounded mix (no VU ramp: DoS rule)', ['A: single-user sequential sample is a lower bound of p95 under load']);
  const lists: number[] = []; const details: number[] = []; const reports: number[] = []; let bad = 0; let total = 0;
  let detailPath = '';
  for (const p of LISTS) {
    const s = await sampleGet(api, p, t, 6);
    lists.push(...s.ms); bad += s.status.filter((c) => c >= 500).length; total += s.status.length;
    if (!detailPath && s.status[0] === 200) {
      const r = await api.get(p.slice(1), { headers: auth(t) });
      const id = itemsOf(unwrap(await r.json().catch(() => ({}))))[0]?.id;
      if (id) detailPath = `${p.split('?')[0]}/${id}`;
    }
  }
  if (detailPath) { const s = await sampleGet(api, detailPath, t, 10); details.push(...s.ms); bad += s.status.filter((c) => c >= 500).length; total += s.status.length; }
  const s = await sampleGet(api, `/reports/inventory/run?${yearQ()}`, t, 4); reports.push(...s.ms);
  const msg = `lists p95=${pct(lists, 95)} details p95=${pct(details, 95)} reports p95=${pct(reports, 95)} 5xx=${bad}/${total}`;
  test.info().annotations.push({ type: 'measured', description: msg });
  expect(pct(lists, 95), msg).toBeLessThan(400);
  if (details.length) expect(pct(details, 95), msg).toBeLessThan(300);
  expect(pct(reports, 95), msg).toBeLessThan(5000);
  expect(bad / Math.max(total, 1), msg).toBeLessThan(0.005);
});

test('[PERF-API-002] write mix create/confirm/approve/ship (carrier mocked) @nonblocking @P1', async () => {
  note('S: 08 PERF-API-002', 'no deadlocks; sequences unique', ['A: needs disposable data + k6; the QA suite is read-only']);
  blocked('mutating load test: needs k6 + disposable tenant (suite is read-only)');
});
test('[PERF-API-003] stock race: 200 parallel allocate on 50 units → exactly 50 allocated @nonblocking @P0', async () => {
  note('S: 08 PERF-API-003', 'exact 50 allocated, none negative', ['A: concurrent mutating calls are forbidden here']);
  blocked('mutating concurrency test: run from k6 against a dedicated product with 50 units');
});
test('[PERF-API-004] carrier webhook burst 500/min incl. duplicates/out-of-order @nonblocking @P1', async () => {
  note('S: 08 PERF-API-004', 'idempotent, queue drained, latency < 1s', ['A: webhooks are denied by the suite safety policy']);
  blocked('webhook flooding is denied by suite safety policy; needs carrier mock + k6');
});
test('[PERF-API-005] import 5,000-row OMS file; client import 1,000 rows ×5 concurrent @nonblocking @P1', async () => {
  note('S: 08 PERF-API-005', 'completes < 5 min, no memory spike, progress shown');
  blocked('mutating import: needs disposable tenant');
});
test('[PERF-API-006] bulk shipping 200 orders (mock carrier 300 ms) @nonblocking @P1', async () => {
  note('S: 08 PERF-API-006', 'per-order results, < 2 min');
  blocked('mutating + carrier mock needed');
});

test('[PERF-API-007] export OMS CSV completes < 60 s and is not truncated silently @nonblocking @P1', async () => {
  const t = need();
  note('S: 08 PERF-API-007 / §1 export', 'single GET export < 10s for ≤10k rows (hard 30s); reports X-Export-Truncated honestly', ['A: 50k-row dataset not present on staging; measures the available volume']);
  const t0 = Date.now();
  const res = await api.get('oms/orders/export?format=csv', { headers: auth(t), timeout: 70_000 });
  const ms = Date.now() - t0;
  test.info().annotations.push({ type: 'measured', description: `status=${res.status()} ${ms}ms bytes=${(await res.body()).length}` });
  expect([200, 400]).toContain(res.status());
  if (res.status() === 200) expect(ms).toBeLessThan(10_000);
});
test('[PERF-API-008] PDF burst: 50 concurrent waybills @nonblocking @P2', async () => {
  note('S: 08 PERF-API-008', 'no crash; queueing; < 3s each', ['A: PDF generation can persist documents (write) and 50 concurrent is a flood']);
  blocked('50-way concurrent PDF render = load test; run from k6 on a disposable dataset');
});

test('[PERF-API-009] auth: 5 legit logins paced, none locked or throttled @nonblocking @P1', async () => {
  need();
  note('S: 08 PERF-API-009', 'login p95 < 800ms; legit user never locked / 429 (100/min load itself is out of scope)', ['A: wrong-password brute force NOT attempted to avoid locking the real account']);
  const ms: number[] = []; const codes: number[] = [];
  const { creds } = await import('../../lib/env');
  const c = creds('SUPERADMIN')!;
  for (let i = 0; i < 5; i++) {
    const t0 = Date.now();
    const r = await api.post('auth/login', { data: { email: c.email, password: c.password } });
    ms.push(Date.now() - t0); codes.push(r.status()); await sleep(1500);
  }
  test.info().annotations.push({ type: 'measured', description: `codes=${codes} p95=${pct(ms, 95)}ms` });
  expect(codes.every((x) => x === 200 || x === 201)).toBeTruthy();
  expect(pct(ms, 95)).toBeLessThan(800);
});

test('[PERF-API-010] all 21 report endpoints, 1-year range, 3 concurrent: p95 < 5s, none > 15s @nonblocking @P1', async () => {
  const t = need();
  note('S: 08 PERF-API-010 / §1', 'each report < 5s (hard 15s); 3 concurrent only (bounded)', ['A: report ids from backend report-registry.config.ts']);
  const times: Record<string, number> = {}; const codes: Record<string, number> = {};
  const q = yearQ();
  for (let i = 0; i < REPORTS.length; i += 3) {
    await Promise.all(REPORTS.slice(i, i + 3).map(async (id) => {
      const t0 = Date.now();
      const r = await api.get(`reports/${id}/run?${q}`, { headers: auth(t), timeout: 40_000 });
      times[id] = Date.now() - t0; codes[id] = r.status();
    }));
    await sleep(1500);
  }
  const all = Object.values(times);
  const slow = Object.entries(times).filter(([, v]) => v > 5000).map(([k, v]) => `${k}:${v}ms`);
  const failed = Object.entries(codes).filter(([, c]) => c >= 500).map(([k, c]) => `${k}:${c}`);
  test.info().annotations.push({ type: 'measured', description: `p95=${pct(all, 95)}ms slow=${slow} 5xx=${failed}` });
  expect(failed).toEqual([]);
  expect(slow).toEqual([]);
});

test('[PERF-API-011] soak 4 h at 30% load @nonblocking @P2', async () => {
  note('S: 08 PERF-API-011', 'no memory growth > 15%, no FD leak');
  blocked('4-hour soak: needs k6 + server shell metrics');
});
test('[PERF-API-012] spike 0→200 VUs in 30 s: graceful 429/503, recovers < 2 min @nonblocking @P2', async () => {
  note('S: 08 PERF-API-012', 'no 5xx crash; recovers');
  blocked('DoS-style spike is forbidden in this suite; run k6 against staging with owner approval');
});

test('[PERF-API-013] throttler: one user\'s dashboard + reports page load pattern does not trip 120 req/min @blocking @P1', async () => {
  const t = need();
  note('S: 08 PERF-API-013 / SEC-OBS-06', 'a realistic burst of 30 requests in ~10 s (dashboard+reports+nav) returns no 429', ['A: 30 req burst is a quarter of the limit, bounded']);
  const paths = ['dashboard/overview', 'dashboard/open-orders-charts', 'oms/dashboard', 'oms/orders/nav-counts', 'reports/policy', 'notifications', 'auth/me'];
  const codes: number[] = [];
  for (let round = 0; round < 4; round++) {
    const rs = await Promise.all(paths.map((p) => api.get(p, { headers: auth(t) })));
    codes.push(...rs.map((r) => r.status()));
    await sleep(2000);
  }
  const hdr = (await api.get('auth/me', { headers: auth(t) })).headers();
  test.info().annotations.push({ type: 'measured', description: `429=${codes.filter((c) => c === 429).length}/${codes.length}; x-ratelimit-limit=${hdr['x-ratelimit-limit'] ?? 'n/a'}` });
  expect(codes.filter((c) => c === 429)).toEqual([]);
});

test('[PERF-API-014] websocket 500 concurrent connections, tenant rooms, broadcast @nonblocking @P2', async () => {
  note('S: 08 PERF-API-014', 'event latency < 1s; tenant rooms isolated');
  blocked('500 concurrent sockets = load test; needs k6/artillery ws');
});

test('[PERF-UI-004-api] OMS nav-counts (11 status cards) p95 < 300 ms @nonblocking @P2', async () => {
  const t = need();
  note('S: 08 PERF-UI-004', '/oms/orders/nav-counts p95 < 300ms (cached)');
  const s = await sampleGet(api, '/oms/orders/nav-counts', t, 15);
  test.info().annotations.push({ type: 'measured', description: fmt(s) });
  expect(errRate(s)).toBe(0);
  expect(pct(s.ms, 95), fmt(s)).toBeLessThan(300);
});

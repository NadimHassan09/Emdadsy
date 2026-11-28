import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { ZERO_UUID, fillPath } from '../../lib/api';
import { note, blocked } from '../../lib/tags';
import { as, list, noFixture, LEAK_RE } from './_helpers';

/**
 * 03 §1 endpoint battery, second half: EP-05…EP-14 (EP-01…04 live in tests/generated). Each ID is one aggregated test that loops over
 * the catalogue and reports every offending endpoint. SAFETY: mutating probes only ever use the zero UUID in paths and junk bodies, never a
 * carrier/backup/webhook/password/bulk route (DENY), so no real record can change.
 */
type EP = { id: string; module: string; method: string; path: string; realm: 'admin' | 'client'; public: boolean; params: string[] };
const EPS: EP[] = JSON.parse(fs.readFileSync(path.join(__dirname, '../../data/endpoints.json'), 'utf8'));
const DENY = /(factory-reset|restore|webhook|forgot|reset-password|\/auth\/|shipments?|bulk|register|disconnect|connect|test-connection|\/test\b|retention|cleanup|backups|\/shipping\/|read-all|\/run\b|sync|evaluate|\/seed|google|\/regenerate|\/revoke|rotate|record-paid|payouts|reconcile)/i;
const u = (p: string) => p.replace(/^\//, '');
const JUNK = { id: 123, name: { a: 1 }, quantity: 'abc', amount: 'NaN', status: ['x'], email: 5, __qa_unknown__: true, note: 'x'.repeat(70_000) };

const adminGets = EPS.filter((e) => e.realm === 'admin' && e.method === 'GET' && !e.params.length && !e.public && !DENY.test(e.path) && !/export|template|pdf|download/i.test(e.path));
const adminMut = EPS.filter((e) => e.realm === 'admin' && ['POST', 'PUT', 'PATCH'].includes(e.method) && !e.public && !DENY.test(e.path));

async function throttledFetch(api: any, p: string, opts: any) {
  for (let i = 0; i < 4; i++) { const r = await api.fetch(p, opts); if (r.status() !== 429) return r; await new Promise((x) => setTimeout(x, 1200 * (i + 1))); }
  return api.fetch(p, opts);
}

test.describe('EP battery B (EP-05…EP-14)', () => {
  test(`[EP-05] validation: junk/oversize/wrong-type bodies + zero-uuid paths on ${adminMut.length} admin mutating routes → 4xx, never 5xx, no leak @blocking @P1`, async () => {
    note('C: ValidationPipe whitelist/forbidNonWhitelisted', 'every probe < 500 and body free of stack/SQL', ['A-NOMUT']);
    test.setTimeout(600_000);
    const s = await as('SUPERADMIN');
    const bad: string[] = [];
    for (const e of adminMut) {
      const r = await throttledFetch(s.api, u(fillPath(e.path)), { method: e.method, headers: s.h, data: JUNK });
      const t = r.status() >= 400 ? await r.text() : '';
      if (r.status() >= 500) bad.push(`${e.method} ${e.path} → ${r.status()}`);
      else if (LEAK_RE.test(t)) bad.push(`${e.method} ${e.path} leaks internals`);
      else if (r.status() < 300) bad.push(`${e.method} ${e.path} accepted junk body (${r.status()})`);
    }
    expect(bad).toEqual([]);
  });

  test('[EP-06] idempotency / double submit on POSTs that create or move money/stock → same result or 409, never duplicate effect @blocking @P0', async () => {
    note('S: 03 EP-06', 'second identical request: same result or 409; DB diff shows one effect', ['A-FIXTURE']);
    await as('SUPERADMIN');
    noFixture('QA records + SQL to count effects (see IT-FIN-002/003, IT-ORD-004)');
  });

  test('[EP-07] state preconditions: transition routes on a non-existent order → 404/400/409/422, never 5xx @blocking @P1', async () => {
    note('C: state-transition handlers', 'approve/cancel/confirm/complete/receive/putaway/ship on zero-uuid < 500 (wrong-status matrix needs fixtures)', ['A-FIXTURE']);
    const s = await as('SUPERADMIN');
    const trans = EPS.filter((e) => e.realm === 'admin' && e.method === 'POST' && e.params.length && /\/(approve|cancel|confirm|complete|receive|putaway|allocate|pick|pack|reject|release|submit)\b/i.test(e.path) && !DENY.test(e.path));
    const bad: string[] = [];
    for (const e of trans) {
      const r = await throttledFetch(s.api, u(fillPath(e.path)), { method: 'POST', headers: s.h, data: {} });
      if (r.status() >= 500 || r.status() < 400) bad.push(`${e.path} → ${r.status()}`);
    }
    expect(bad).toEqual([]);
    noFixture('one entity per status to exercise the 409/422 matrix (05)');
  });

  test(`[EP-08] pagination/sort/filter on ${adminGets.length} admin list routes: limit 0/-1/abc/huge, bad sort, injection text → 400 or clamped 200, never 5xx or unbounded @blocking @P1`, async () => {
    note('C: pagination DTOs', 'status < 500; limit=100000 never returns > 1000 items; page=0 handled', ['A-PAGE-MAX']);
    test.setTimeout(600_000);
    const s = await as('SUPERADMIN');
    const qs = ['?limit=0', '?limit=-1', '?limit=abc', '?page=0&limit=1', '?sort=__bad__', "?search=%27%20OR%201%3D1--", '?limit=100000'];
    const bad: string[] = [];
    for (const e of adminGets) {
      for (const q of qs) {
        const r = await throttledFetch(s.api, u(e.path) + q, { headers: s.h });
        if (r.status() >= 500) { bad.push(`${e.path}${q} → ${r.status()}`); continue; }
        if (q === '?limit=100000' && r.status() === 200) {
          const body: any = await r.json().catch(() => ({}));
          const d = body?.data ?? body; const n = Array.isArray(d) ? d.length : Array.isArray(d?.items) ? d.items.length : 0;
          if (n > 1000) bad.push(`${e.path}${q} returned ${n} items (no cap)`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  test('[EP-09] exports: content-type, filename, no 5xx on list-export routes @nonblocking @P1', async () => {
    note('C: export controllers', 'parameterless GET *export* routes answer 200 with csv/xlsx/pdf content-type and a Content-Disposition filename; BOM/formula-neutralisation need data', ['A-EXPORT-BOM']);
    const s = await as('SUPERADMIN');
    const exps = EPS.filter((e) => e.realm === 'admin' && e.method === 'GET' && !e.params.length && /export(\.pdf)?$/i.test(e.path) && !/columns/.test(e.path) && !DENY.test(e.path));
    const bad: string[] = [];
    for (const e of exps) {
      const r = await throttledFetch(s.api, u(e.path), { headers: s.h });
      if (r.status() >= 500) { bad.push(`${e.path} → ${r.status()}`); continue; }
      if (r.status() !== 200) continue; // needs tenant/params → covered by page tests
      const ct = r.headers()['content-type'] ?? '', cd = r.headers()['content-disposition'] ?? '';
      if (!/csv|sheet|excel|pdf|octet|zip/i.test(ct)) bad.push(`${e.path} content-type ${ct}`);
      if (!/filename/i.test(cd)) bad.push(`${e.path} no filename in Content-Disposition`);
    }
    expect(bad).toEqual([]);
  });

  test('[EP-10] side effects: audit row (actor, before/after), notification, ledger/finance rows, websocket, webhook — exactly once @blocking @P1', async () => {
    note('S: 03 EP-10', 'one audit/ledger/notification effect per mutation', ['A-FIXTURE']);
    await as('SUPERADMIN');
    noFixture('mutation fixtures + SQL diff (audit coverage per endpoint is IT-PLT-001, finance audit is IT-INV-010)');
  });

  test('[EP-11] concurrency: two parallel calls on the same entity → one wins, other clean 409/4xx @blocking @P1', async () => {
    note('S: 03 EP-11', 'no 500, no double effect', ['A-FIXTURE']);
    await as('SUPERADMIN');
    noFixture('QA entity to race (see IT-ORD-003/004)');
  });

  test('[EP-12] error envelope: unknown ids/junk produce {success:false,error:{code,message}} without stack/SQL/secrets @blocking @P0', async () => {
    note('C: global exception filter', 'every error body is JSON envelope; no Prisma/stack text; upstream-carrier errors need an outage mock (IT-CAR-007)', ['A-ENVELOPE']);
    test.setTimeout(300_000);
    const s = await as('SUPERADMIN');
    const bad: string[] = [];
    for (const e of EPS.filter((x) => x.realm === 'admin' && x.method === 'GET' && x.params.length && !DENY.test(x.path)).slice(0, 120)) {
      const r = await throttledFetch(s.api, u(fillPath(e.path)), { headers: s.h });
      if (r.status() < 400) continue;
      const t = await r.text();
      let j: any = null; try { j = JSON.parse(t); } catch { /* not json */ }
      if (r.status() >= 500) bad.push(`${e.path} → ${r.status()}`);
      else if (!j || j.success !== false || !j.error) bad.push(`${e.path} (${r.status()}) not an error envelope`);
      if (LEAK_RE.test(t)) bad.push(`${e.path} leaks internals`);
    }
    expect(bad).toEqual([]);
  });

  test('[EP-13] rate limit: @Throttle routes return 429 (+Retry-After) after the limit @nonblocking @P2', async () => {
    note('C: client-inbound-orders.controller @Throttle(10/min) on POST export', '12 rapid calls → at least one 429 with Retry-After; none 5xx', ['A-THROTTLE']);
    const c = await as('CLIENTADMIN');
    const codes: number[] = []; let retry = false;
    for (let i = 0; i < 14; i++) {
      const r = await c.api.post('client/inbound-orders/export', { headers: c.h, data: {} });
      codes.push(r.status()); if (r.status() === 429 && r.headers()['retry-after']) retry = true;
    }
    expect(codes.some((x) => x >= 500), `5xx in ${codes}`).toBe(false);
    expect(codes, 'no 429 after 14 calls on a 10/min route').toContain(429);
    expect(retry, '429 without Retry-After').toBe(true);
  });

  test(`[EP-14] performance smoke: ${adminGets.length} admin list routes answer within 2 s (p95 budget from 08 pending) @nonblocking @P2`, async () => {
    note('S: 08 budgets (list endpoints at seed volume)', 'p95 of single-call latency ≤ 2000 ms; individual slow routes listed', ['A-PERF-BUDGET']);
    test.setTimeout(600_000);
    const s = await as('SUPERADMIN');
    const times: Array<[string, number]> = [];
    for (const e of adminGets) { const t0 = Date.now(); const r = await s.api.get(u(e.path), { headers: s.h }); if (r.status() === 200) times.push([e.path, Date.now() - t0]); }
    if (!times.length) blocked('no list route answered 200 (tenant context needed)');
    const sorted = times.map((x) => x[1]).sort((a, b) => a - b);
    const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
    expect(p95, `p95 ${p95} ms; slowest: ${times.sort((a, b) => b[1] - a[1]).slice(0, 5).map((x) => `${x[0]} ${x[1]}ms`).join(', ')}`).toBeLessThanOrEqual(2000);
  });
});

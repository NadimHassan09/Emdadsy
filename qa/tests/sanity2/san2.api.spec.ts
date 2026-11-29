import { test, expect } from '@playwright/test';
import { execSync } from 'node:child_process';
import path from 'node:path';
import { request as pwRequest } from '@playwright/test';
import { newApi } from '../../lib/api';
import { note, blocked } from '../../lib/tags';
import { ADMIN_URL, CLIENT_URL, IGNORE_TLS, assertStagingOnly } from '../../lib/env';
import { ctx, getJson, itemsOf, deepFind, num, qaFixture, createQaOrder, cancelQaOrder } from '../system/_h';

/** 07-sanity SAN-001..017 (plan IDs). Read-only except SAN-007 (creates + cancels one QA- order). */
const sh = (cmd: string, cwd?: string) => execSync(cmd, { encoding: 'utf8', timeout: 30000, cwd, stdio: ['ignore', 'pipe', 'pipe'] });

test.describe('SAN plan checks', () => {
  test('[SAN-001] Backend up: /ops/health/live and /ready 200 @blocking @P0', async () => {
    note('S: doc 07', 'live 200, ready 200 (DB+Redis)');
    const { api, h } = await ctx();
    for (const p of ['ops/health/live', 'ops/health/ready']) expect((await api.get(p, { headers: h })).status(), p).toBe(200);
  });

  test('[SAN-002] PM2: id 1 online (only when pm2 is on this host) @nonblocking @P0', async () => {
    note('S: doc 07', 'pm2 process id 1 status online');
    let out: string;
    try { out = sh('pm2 jlist'); } catch { blocked('pm2 not available on this machine (run on the VPS)'); }
    const list = JSON.parse(out!.slice(out!.indexOf('[')));
    const p = list.find((x: any) => x.pm_id === 1);
    expect(p?.pm2_env?.status).toBe('online');
  });

  test('[SAN-003] Frontends served: admin + client index.html 200 and every referenced asset 200 @blocking @P0', async () => {
    note('S: doc 07', 'index 200; each /assets/*.js|css 200');
    assertStagingOnly();
    const api = await pwRequest.newContext({ ignoreHTTPSErrors: IGNORE_TLS });
    for (const base of [ADMIN_URL, CLIENT_URL]) {
      const r = await api.get(base + '/');
      expect(r.status(), base).toBe(200);
      const html = await r.text();
      const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
      expect(assets.length, `${base} index.html references no assets`).toBeGreaterThan(0);
      for (const a of assets) expect((await api.get(base + a)).status(), base + a).toBe(200);
    }
  });

  test('[SAN-004] Admin login + /auth/me role super_admin @blocking @P0', async () => {
    note('S: doc 07', 'me 200, role super_admin');
    const { api, h } = await ctx('SUPERADMIN');
    const me = await getJson(api, h, 'auth/me');
    expect(me.status).toBe(200);
    expect(JSON.stringify(me.data)).toMatch(/super_admin/);
  });

  test('[SAN-005] Client login + /client/auth/me @blocking @P0', async () => {
    note('S: doc 07', 'me 200');
    const { api, h } = await ctx('CLIENTADMIN');
    expect((await api.get('client/auth/me', { headers: h })).status()).toBe(200);
  });

  test('[SAN-006] One list per area loads with data: dashboard, products, inbound, outbound, OMS, finance overview, invoices, shipping providers @blocking @P0', async () => {
    note('S: doc 07 (/shipping/companies in doc is shipping/providers in code)', '200 and non-empty for each');
    const { api, h } = await ctx();
    const empty: string[] = [];
    for (const p of ['dashboard/overview', 'products?limit=5', 'inbound-orders?limit=5', 'outbound-orders?limit=5', 'oms/orders?limit=5', 'finance/overview', 'billing/invoices?limit=5', 'shipping/providers']) {
      let r = await getJson(api, h, p);
      for (let i = 0; i < 3 && r.status === 429; i++) { await new Promise((x) => setTimeout(x, 3000)); r = await getJson(api, h, p); } // global throttle under parallel workers is noise
      expect(r.status, p).toBe(200);
      const d = r.data;
      const has = Array.isArray(d) ? d.length > 0 : d && typeof d === 'object' && (itemsOf(d).length > 0 || Object.keys(d).length > 0 && !('items' in d));
      if (!has) empty.push(p);
    }
    expect(empty, 'areas returning no data').toEqual([]);
  });

  test('[SAN-007] Create + cancel one QA- OMS order on the Test company; status moves, stock released @blocking @P0', async () => {
    note('S: doc 07', 'create 2xx; cancel 2xx; status cancelled; available stock back to pre-create value');
    const { api, h } = await ctx();
    const fx = await qaFixture(api, h);
    const avail = async () => num(itemsOf((await getJson(api, h, `inventory/stock/by-product?companyId=${fx.companyId}&limit=200`)).data).find((r: any) => (r.productId ?? r.id) === fx.productId)?.available ?? 0);
    const before = await avail();
    const o = await createQaOrder(api, h, fx);
    expect(await cancelQaOrder(api, h, o.id)).toBeLessThan(300);
    let st = (await getJson(api, h, `oms/orders/${o.id}`)).data;
    for (let i = 0; i < 3 && !(st?.status ?? st?.order?.status); i++) { await new Promise((x) => setTimeout(x, 3000)); st = (await getJson(api, h, `oms/orders/${o.id}`)).data; }
    expect(String(st?.status ?? st?.order?.status)).toBe('cancelled');
    expect(await avail(), 'stock not released after cancel').toBe(before);
  });

  test('[SAN-008] FX: active rate present, usable, last success < 24 h @blocking @P0', async () => {
    note('S: doc 07 (doc path /shipping/companies; FX lives at shipping/fx)', 'activeRate>0, usable, lastSuccessfulAt within 24 h (automatic mode)');
    const { api, h } = await ctx();
    const fx = (await getJson(api, h, 'shipping/fx')).data;
    expect(num(fx.activeRate)).toBeGreaterThan(0);
    expect(fx.usable).toBe(true);
    if (fx.mode === 'automatic') expect((Date.now() - new Date(fx.lastSuccessfulAt).getTime()) / 3600000, 'hours since last FX success').toBeLessThan(24);
  });

  test('[SAN-009] Print: waybill PDF for an existing order renders (application/pdf, ≥1 KB) @nonblocking @P1', async () => {
    note('S: doc 07', 'POST oms/orders/waybills/pdf → 200 pdf');
    const { api, h } = await ctx();
    const o = itemsOf((await getJson(api, h, 'oms/orders?limit=5')).data)[0];
    if (!o) blocked('no OMS order');
    const r = await api.post('oms/orders/waybills/pdf', { headers: h, data: { orderIds: [o.id] } });
    expect([200, 201], `waybill pdf status (body ${(await r.text()).slice(0, 150)})`).toContain(r.status());
    expect(r.headers()['content-type']).toContain('pdf');
    expect((await r.body()).length).toBeGreaterThan(1000);
  });

  test('[SAN-010] Realtime: realtime/version and presence endpoints answer (PARTIAL: socket event delivery needs UI) @nonblocking @P1', async () => {
    note('S: doc 07', 'realtime/version 200');
    const { api, h } = await ctx();
    expect((await getJson(api, h, 'realtime/version')).status).toBe(200);
    expect((await getJson(api, h, 'notifications')).status).toBe(200);
  });

  test('[SAN-011] Export CSV from OMS list returns a file with header + rows @nonblocking @P1', async () => {
    note('S: doc 07', 'POST oms/orders/export {format:csv} → 200 text/csv with ≥2 lines');
    const { api, h } = await ctx();
    const r = await api.post('oms/orders/export', { headers: h, data: { format: 'csv' } });
    expect([200, 201], `export status`).toContain(r.status());
    expect((await r.text()).trim().split('\n').length).toBeGreaterThanOrEqual(2);
  });

  test('[SAN-012] Language switch AR/EN + dark mode on dashboard (UI) @nonblocking @P1', async () => {
    note('S: doc 07', 'toggle persists, no layout break');
    blocked('UI-only: covered by e2e projects (admin-desktop); not assertable from api project');
  });

  test('[SAN-013] Backup health healthy and last successful backup < 26 h @blocking @P1', async () => {
    note('S: doc 07', 'backups/health severity healthy; hoursSinceLastSuccessfulBackup < 26');
    const { api, h } = await ctx();
    const r = await getJson(api, h, 'backups/health');
    expect(r.status).toBe(200);
    const hrs = deepFind(r.data, 'hoursSinceLastSuccessfulBackup');
    expect(hrs, 'no successful backup recorded').not.toBeNull();
    expect(num(hrs), 'hours since last successful backup').toBeLessThan(26);
    const sev = deepFind(r.data, 'severity') ?? deepFind(r.data, 'status');
    if (sev) expect(String(sev)).toBe('healthy');
  });

  test('[SAN-014] Logs: no new error stack in last 200 pm2 log lines (only when pm2 is on this host) @nonblocking @P1', async () => {
    note('S: doc 07', 'no lines like "    at Foo (file:line)" in pm2 logs 1 --lines 200');
    let out = '';
    try { out = sh('pm2 logs 1 --lines 200 --nostream 2>&1'); } catch (e: any) { if (!e.stdout) blocked('pm2 not available on this machine'); out = String(e.stdout); }
    const stacks = out.split('\n').filter((l) => /^\s+at .+\(.+:\d+:\d+\)/.test(l));
    expect(stacks.slice(0, 3), 'error stack frames in recent logs').toEqual([]);
  });

  test('[SAN-015] DB migrations status clean (prisma migrate status, needs DATABASE_URL) @nonblocking @P1', async () => {
    note('S: doc 07', '"Database schema is up to date"');
    if (!process.env.DATABASE_URL) blocked('DATABASE_URL not set (read-only prisma migrate status)');
    let out = '';
    try { out = sh('npx prisma migrate status 2>&1', path.resolve(__dirname, '../../../backend')); } catch (e: any) { out = String(e.stdout ?? e.message); }
    expect(out).toMatch(/up to date/i);
  });

  test('[SAN-016] Mobile 390 px: dashboard + OMS list without horizontal scroll (UI) @nonblocking @P2', async () => {
    note('S: doc 07', 'scrollWidth ≤ clientWidth');
    blocked('UI-only: covered by layout battery (admin-mobile project)');
  });

  test('[SAN-017] Webhook reachable: unsigned POST /shipping/webhooks/SENA_EXPRESS rejected 400/401/403, not 5xx @blocking @P2', async () => {
    note('S: doc 07', '4xx');
    const api = await newApi();
    const r = await api.post('shipping/webhooks/SENA_EXPRESS', { data: { status: 'delivered', awb: 'QA-NONE' } });
    expect([400, 401, 403]).toContain(r.status());
  });
});

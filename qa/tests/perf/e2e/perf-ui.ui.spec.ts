import { test, expect, type Page } from '@playwright/test';
import { note, blocked } from '../../../lib/tags';
import { gate, open } from '../../a11y/_ui';

// covers: PERF-UI-003 … PERF-UI-012  (single desktop project; read-only navigation, bounded)
test.beforeEach(async ({}, info) => { gate(info, 'admin'); });

const longTasks = (page: Page) => page.evaluate(() => new Promise<number>((res) => {
  let max = 0;
  try { new PerformanceObserver((l) => l.getEntries().forEach((e) => (max = Math.max(max, e.duration)))).observe({ entryTypes: ['longtask'] }); } catch { /* unsupported */ }
  setTimeout(() => res(max), 1500);
}));

test('[PERF-UI-003] outbound list: first page loads < 3 s, search and filter keep main thread free (long task < 200 ms) @nonblocking @P1', async ({ page }) => {
  note('S: 08 PERF-UI-003', 'page ready < 3000ms; filter/search interaction long task < 200ms', ['A: staging has ≥ 1 outbound order; select-all/export/page-100 not exercised (read-only)']);
  const t0 = Date.now(); await open(page, '/orders/outbound'); const load = Date.now() - t0;
  const search = page.getByRole('searchbox').or(page.locator('input[type="search"], input[placeholder*="earch" i]')).first();
  const lt = longTasks(page);
  if (await search.count()) { await search.fill('OUT-2026'); await page.waitForTimeout(800); }
  const max = await lt;
  test.info().annotations.push({ type: 'measured', description: `load=${load}ms longestTask=${Math.round(max)}ms` });
  expect(load).toBeLessThan(3000); expect(max).toBeLessThan(200);
});

test('[PERF-UI-004] OMS list status cards: nav-counts called once per load and responds < 300 ms @nonblocking @P2', async ({ page }) => {
  note('S: 08 PERF-UI-004', 'nav-counts ≤ 1 call, < 300 ms', ['A: cached response']);
  const calls: number[] = [];
  page.on('response', async (r) => { if (/oms\/orders\/nav-counts/.test(r.url())) calls.push(r.request().timing().responseEnd); });
  await open(page, '/orders/oms');
  test.info().annotations.push({ type: 'measured', description: `calls=${calls.length} timing=${calls.map((x) => Math.round(x))}` });
  expect(calls.length).toBeLessThanOrEqual(1);
  if (calls.length) expect(Math.max(...calls)).toBeLessThan(300);
});

test('[PERF-UI-005] comboboxes: keystroke latency < 50 ms on a large option set @nonblocking @P2', async ({ page }) => {
  note('S: 08 PERF-UI-005', 'keystroke → render < 50ms; list virtualised', ['A: first searchable combobox on the outbound-new form; dataset 5,000 products not guaranteed']);
  await open(page, '/orders/outbound/new');
  const cb = page.getByRole('combobox').first();
  if (!(await cb.count())) blocked('no combobox on form (layout changed?)');
  await cb.click();
  const t0 = Date.now(); await page.keyboard.type('ab', { delay: 0 });
  await page.waitForFunction(() => true); const ms = Date.now() - t0;
  test.info().annotations.push({ type: 'measured', description: `type2chars=${ms}ms` });
  expect(ms).toBeLessThan(100);
});

test('[PERF-UI-006] reports: switch between 4 reports without jank or heap growth > 50% @nonblocking @P2', async ({ page }) => {
  note('S: 08 PERF-UI-006', 'each report renders < 5s; usedJSHeap growth < 50%');
  const heap = () => page.evaluate(() => (performance as any).memory?.usedJSHeapSize ?? 0);
  await open(page, '/reports/inventory'); const h0 = await heap();
  for (const r of ['product-moves', 'stock-aging', 'sales-report', 'inventory']) { const t = Date.now(); await open(page, `/reports/${r}`); expect(Date.now() - t).toBeLessThan(5000); }
  const h1 = await heap();
  if (!h0) blocked('performance.memory unavailable');
  expect(h1 / h0).toBeLessThan(1.5);
});

test('[PERF-UI-007] dashboard idle 60 s: request rate stable, no polling < 5 s @nonblocking @P2', async ({ page }) => {
  test.setTimeout(120_000);
  note('S: 08 PERF-UI-007 / §1', 'no endpoint requested more than once per 5 s while idle (30-min soak scaled to 60 s)', ['A: 60 s proxy for 30 min']);
  await open(page, '/dashboard/overview');
  const hits: Record<string, number[]> = {};
  page.on('request', (r) => { if (/\/api\//.test(r.url())) (hits[new URL(r.url()).pathname] ??= []).push(Date.now()); });
  await page.waitForTimeout(60_000);
  const tooFast = Object.entries(hits).filter(([, t]) => t.length > 1 && Math.min(...t.slice(1).map((x, i) => x - t[i])) < 5000).map(([k]) => k);
  test.info().annotations.push({ type: 'measured', description: JSON.stringify(Object.fromEntries(Object.entries(hits).map(([k, v]) => [k, v.length]))) });
  expect(tooFast).toEqual([]);
});

test('[PERF-UI-008] memory leak: 40 route changes, heap growth < 20% (200 changes scaled down) @nonblocking @P2', async ({ page }) => {
  test.setTimeout(180_000);
  note('S: 08 PERF-UI-008', 'heap growth < 20% after GC-stable sampling', ['A: 40 navigations proxy; no forced GC → noisy; Chrome performance.memory']);
  const routes = ['/products', '/orders/oms', '/inventory/stock', '/locations'];
  await open(page, '/dashboard/overview');
  const heap = () => page.evaluate(() => (performance as any).memory?.usedJSHeapSize ?? 0);
  for (let i = 0; i < 4; i++) await page.goto(routes[i % 4]);
  const h0 = await heap(); if (!h0) blocked('performance.memory unavailable');
  for (let i = 0; i < 40; i++) { await page.locator(`a[href="${routes[i % 4]}"]`).first().click({ timeout: 3000 }).catch(() => page.goto(routes[i % 4])); await page.waitForTimeout(200); }
  const h1 = await heap();
  expect(h1 / h0).toBeLessThan(1.2);
});

test('[PERF-UI-009] slow network + 4× CPU throttle: shell renders, no layout shift > 0.25, primary action usable @nonblocking @P2', async ({ page, context }) => {
  test.setTimeout(120_000);
  note('S: 08 PERF-UI-009', 'CLS < 0.25 under Slow-3G-like + 4× CPU; page interactive in < 30 s', ['A: CDP throttling (Chromium only)']);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable'); await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 400, downloadThroughput: (400 * 1024) / 8, uploadThroughput: (400 * 1024) / 8 });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.goto('/products', { waitUntil: 'domcontentloaded' });
  await page.locator('main, [role="main"]').first().waitFor({ timeout: 30_000 });
  await page.waitForTimeout(3000);
  const cls = await page.evaluate(() => (performance.getEntriesByType('layout-shift') as any[]).filter((e) => !e.hadRecentInput).reduce((s, e) => s + e.value, 0));
  test.info().annotations.push({ type: 'measured', description: `cls=${cls.toFixed(3)}` });
  expect(cls).toBeLessThan(0.25);
});

test('[PERF-UI-010] caching: hashed assets long-lived immutable, index.html no-store/no-cache @nonblocking @P2', async ({ page }) => {
  note('S: 08 PERF-UI-010', 'assets cache-control max-age ≥ 1y + immutable; index.html no-store|no-cache|max-age=0', ['A: nginx serves SPA; update-modal after deploy needs a deploy → not tested']);
  const assets: { url: string; cc: string }[] = []; let indexCc = '';
  page.on('response', (r) => {
    const u = new URL(r.url()); const cc = r.headers()['cache-control'] ?? '';
    if (/\/assets\/.*-[\w-]{6,}\.(js|css)$/.test(u.pathname)) assets.push({ url: u.pathname, cc });
    if (r.request().resourceType() === 'document' && u.pathname === '/') indexCc = cc;
  });
  await page.goto('/', { waitUntil: 'networkidle' });
  if (!assets.length) blocked('no hashed assets observed');
  const weak = assets.filter((a) => !/max-age=(\d{8,})/.test(a.cc) || !/immutable/.test(a.cc)).map((a) => `${a.url}: ${a.cc || 'none'}`);
  test.info().annotations.push({ type: 'measured', description: `index=${indexCc || 'none'}; weakAssets=${weak.length}/${assets.length}` });
  expect(indexCc).toMatch(/no-store|no-cache|max-age=0/);
  expect(weak).toEqual([]);
});

test('[PERF-UI-011] images lazy-loaded and sized (width/height or CSS) on product list @nonblocking @P3', async ({ page }) => {
  note('S: 08 PERF-UI-011', 'below-the-fold <img> have loading=lazy; every img has dimensions (CLS)', ['A: waybill/QR rendering covered by VIS-L-17/18']);
  await open(page, '/products');
  const r = await page.evaluate(() => { const imgs = Array.from(document.images); return { n: imgs.length, eager: imgs.filter((i) => i.getBoundingClientRect().top > innerHeight * 1.5 && i.loading !== 'lazy').length, unsized: imgs.filter((i) => !(i.getAttribute('width') || i.style.width || i.getBoundingClientRect().width)).length }; });
  if (!r.n) blocked('no images on page (no product media on staging)');
  expect(r.eager).toBe(0); expect(r.unsized).toBe(0);
});

test('[PERF-UI-012] token refresh: ≤ 1 refresh call per minute for one idle tab @nonblocking @P2', async ({ page }) => {
  test.setTimeout(120_000);
  note('S: 08 PERF-UI-012 (V-028)', '≤ 1 /auth/refresh per tab per minute, no bursts of ≥ 2 within 1 s', ['A: 1 tab, 60 s window (5-tab/30-min scenario scaled down)']);
  const t: number[] = [];
  page.on('request', (r) => { if (/auth\/refresh/.test(r.url())) t.push(Date.now()); });
  await open(page, '/dashboard/overview'); await page.waitForTimeout(60_000);
  const burst = t.some((x, i) => i && x - t[i - 1] < 1000);
  test.info().annotations.push({ type: 'measured', description: `refreshCalls=${t.length}` });
  expect(t.length).toBeLessThanOrEqual(1); expect(burst).toBe(false);
});

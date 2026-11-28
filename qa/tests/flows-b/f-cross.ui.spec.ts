import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { note, blocked } from '../../lib/tags';
import { ADMIN_URL, IGNORE_TLS, creds } from '../../lib/env';
import { newApi, login, auth, itemsOf, unwrap } from '../../lib/api';
import { QA, RECIPIENT, addr, tomorrow } from './_h';

/**
 * Cross-cutting UX flows (E2E-X-001..005), admin app, desktop viewport (flows run desktop first, 04 §Device rule).
 * Settings are injected through the app's own localStorage keys (wms-ui-language = AR|EN, admin-ui-theme = dark|light,
 * wms.sidebar.collapsed = 1) so no brittle selectors are needed. The UI projects run it once per device project; assertions are device-independent (desktop viewport is forced).
 */
test.use({ baseURL: ADMIN_URL, ignoreHTTPSErrors: IGNORE_TLS, storageState: '.auth/admin.json', viewport: { width: 1920, height: 1080 } });

const routes = (): string[] => {
  const p = path.resolve(__dirname, '../../data/pages.json');
  const all = JSON.parse(fs.readFileSync(p, 'utf8')) as Array<{ app: string; route: string }>;
  return all.filter((x) => x.app === 'admin' && !x.route.includes(':') && !x.route.includes('/new')).map((x) => x.route);
};
const signedIn = async (page: Page) => {
  if (!creds('SUPERADMIN')) blocked('QA_SUPERADMIN_* not set');
  await page.goto('/dashboard/overview');
  if (/\/login/.test(page.url())) blocked('admin UI session missing (.auth/admin.json empty)');
};
const settle = async (page: Page) => { await page.waitForLoadState('domcontentloaded'); await page.waitForTimeout(900); };

test.describe('E2E cross-cutting UX (admin)', () => {
  test('[E2E-X-001] Language switch EN↔AR on every top-level page: RTL, no overflow, no raw translation keys @nonblocking @P1', async ({ page }) => {
    note('S RTL/A-30', 'with wms-ui-language=AR every top-level page has html[dir=rtl], no horizontal page scroll, and no raw i18n keys (like "nav.orders") in visible text', ['A-30']);
    test.setTimeout(240_000);
    await signedIn(page);
    await page.addInitScript(() => localStorage.setItem('wms-ui-language', 'AR'));
    const bad: string[] = [];
    for (const r of routes().slice(0, 40)) {
      await page.goto(r); await settle(page);
      if (/\/login/.test(page.url())) continue;
      const m = await page.evaluate(() => ({ dir: document.documentElement.dir, ov: document.documentElement.scrollWidth - document.documentElement.clientWidth, keys: (document.body.innerText.match(/\b[a-z]{2,}\.[a-z]{2,}(\.[A-Za-z]{2,})+\b/g) ?? []).slice(0, 3) }));
      if (m.dir !== 'rtl') bad.push(`${r}: dir=${m.dir}`);
      if (m.ov > 1) bad.push(`${r}: overflow ${m.ov}px`);
      if (m.keys.length) bad.push(`${r}: raw keys ${m.keys.join(',')}`);
    }
    expect(bad).toEqual([]);
  });

  test('[E2E-X-002] Dark mode on every page: dark background, readable text @nonblocking @P2', async ({ page }) => {
    note('S theme', 'with admin-ui-theme=dark html has class dark and body text/background luminance contrast ≥ 4.5 on each top-level page', []);
    test.setTimeout(240_000);
    await signedIn(page);
    await page.addInitScript(() => localStorage.setItem('admin-ui-theme', 'dark'));
    const bad: string[] = [];
    for (const r of routes().slice(0, 40)) {
      await page.goto(r); await settle(page);
      if (/\/login/.test(page.url())) continue;
      const m = await page.evaluate(() => {
        const lum = (c: string) => { const v = (c.match(/[\d.]+/g) ?? ['0', '0', '0']).slice(0, 3).map(Number).map((x) => { const s = x / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
        const bg = lum(getComputedStyle(document.body).backgroundColor); const fg = lum(getComputedStyle(document.body).color);
        const [hi, lo] = bg > fg ? [bg, fg] : [fg, bg];
        return { dark: document.documentElement.classList.contains('dark'), ratio: (hi + 0.05) / (lo + 0.05) };
      });
      if (!m.dark) bad.push(`${r}: html.dark missing`); else if (m.ratio < 4.5) bad.push(`${r}: contrast ${m.ratio.toFixed(2)}`);
    }
    expect(bad).toEqual([]);
  });

  test('[E2E-X-003] Sidebar collapse is remembered; Ctrl+K quick jump lists pages that all open @nonblocking @P2', async ({ page }) => {
    note('S nav', 'wms.sidebar.collapsed=1 narrows the sidebar; Ctrl+K opens the search with focus; every page link offered renders without error page / login redirect (first 15)', []);
    test.setTimeout(180_000);
    await signedIn(page);
    const width = async () => page.evaluate(() => (document.querySelector('aside, nav') as HTMLElement | null)?.getBoundingClientRect().width ?? 0);
    const open = await width();
    await page.evaluate(() => localStorage.setItem('wms.sidebar.collapsed', '1'));
    await page.reload(); await settle(page);
    const closed = await width();
    expect(closed, `collapsed sidebar (${closed}px) must be narrower than expanded (${open}px)`).toBeLessThan(open);
    await page.evaluate(() => localStorage.setItem('wms.sidebar.collapsed', '0'));
    await page.reload(); await settle(page);
    await page.keyboard.press('Control+k');
    await expect(page.locator('input:focus').first()).toBeVisible();
    await page.keyboard.type('o');
    await page.waitForTimeout(500);
    const hrefs = await page.locator('a[href^="/"]').evaluateAll((els) => Array.from(new Set(els.map((e) => (e as HTMLAnchorElement).getAttribute('href') as string))).filter((h) => !h.includes(':')));
    const bad: string[] = [];
    for (const h of hrefs.slice(0, 15)) {
      const resp = await page.goto(h); await settle(page);
      if ((resp?.status() ?? 200) >= 400 || /\/login/.test(page.url()) || (await page.locator('text=/404|not found|page not found/i').count()) > 0) bad.push(h);
    }
    expect(bad).toEqual([]);
  });

  test('[E2E-X-004] Browser back/forward/refresh in the OMS new-order wizard causes no side effects or duplicates @nonblocking @P1', async ({ page }) => {
    note('S UX', 'reload/back/forward on /orders/oms/new never POSTs an order; page re-renders the form each time. (Whether typed values survive a refresh is recorded as an annotation, no rule exists)', []);
    await signedIn(page);
    const posts: string[] = [];
    page.on('request', (r) => { if (r.method() === 'POST' && /\/oms\/orders(\/|$|\?)/.test(r.url())) posts.push(r.url()); });
    await page.goto('/orders/oms/new'); await settle(page);
    const first = page.locator('input[type="text"], input:not([type])').first();
    await first.fill(`QA-${RECIPIENT.name}`);
    await page.reload(); await settle(page);
    const kept = await page.locator('input[type="text"], input:not([type])').first().inputValue().catch(() => '');
    test.info().annotations.push({ type: 'observed', description: kept.includes('QA-') ? 'typed value survives refresh' : 'typed value is lost on refresh' });
    await page.goto('/orders/oms'); await settle(page);
    await page.goBack(); await settle(page);
    await page.goForward(); await settle(page);
    await page.goBack(); await settle(page);
    expect(page.url()).toMatch(/orders\/oms\/new/);
    expect(posts, 'navigation must not create orders').toEqual([]);
    await expect(page.locator('form, [class*="form"], input').first()).toBeVisible();
  });

  test('[E2E-X-005] Two browsers, two roles: client creates an order, admin list shows it without reload (A-27) @nonblocking @P1', async ({ page }) => {
    note('S A-27 realtime', 'admin OMS list open; client creates a TEST ORDER via API; its order number appears in the admin list within 8 s with no reload', ['A-27']);
    test.setTimeout(90_000);
    if (!creds('CLIENTADMIN') || !creds('SUPERADMIN')) blocked('QA_CLIENTADMIN_* and QA_SUPERADMIN_* required');
    await signedIn(page);
    const api = await newApi(); const ct = await login(api, 'CLIENTADMIN'); const at = await login(api, 'SUPERADMIN');
    const stock = itemsOf(unwrap(await (await api.get('client/stock?limit=100', { headers: auth(ct!) })).json())).find((s) => Number(s.available ?? s.quantityAvailable ?? s.onHand ?? 0) >= 1);
    const productId = stock?.productId ?? stock?.product?.id; if (!productId) blocked('client has no stocked product');
    await page.goto('/orders/oms'); await settle(page);
    const ad = addr('حلب');
    const res = await api.post('client/oms/orders', { headers: auth(ct!), data: { requiredShipDate: tomorrow(), recipientName: RECIPIENT.name, recipientPhone: RECIPIENT.phone, city: ad.governorate, district: ad.city, addressLine1: ad.neighborhood, addressLine2: ad.street, notes: `TEST ORDER ${QA}`, paymentMethod: 'COD', currency: 'USD', lines: [{ productId, requestedQuantity: 1, unitPrice: 20 }] } });
    const o = unwrap(await res.json());
    expect(res.status(), 'client create').toBeLessThan(300);
    try {
      const num = String(o.orderNumber ?? o.code ?? o.number);
      await expect(page.getByText(num).first(), 'new order appears in the open admin list without reload').toBeVisible({ timeout: 8000 });
    } finally {
      await api.post(`oms/orders/${o.id}/cancel`, { headers: auth(at!), data: { reason: 'QA cleanup' }, failOnStatusCode: false });
    }
  });
});

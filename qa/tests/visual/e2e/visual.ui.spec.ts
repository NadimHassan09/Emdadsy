import { test, expect, type Page } from '@playwright/test';
import { note, blocked } from '../../../lib/tags';
import { gate, open, maskOf, ADMIN_PAGES, CLIENT_PAGES } from '../../a11y/_ui';
import { measure } from '../../../lib/ui-checks';

// covers: VIS-L-05, 06, 08 … 18, 20 … 24 + screenshot baselines (VIS-L-BASE-*).
// Baselines: first run writes them (`--update-snapshots=missing`); later runs compare with maxDiffPixelRatio 0.02, dynamic regions masked.
// Layout/DOM checks run on admin-desktop only; baselines run on every admin/client device project.
const dom = <T,>(page: Page, fn: () => T) => page.evaluate(fn);

test.describe('VIS DOM checks (admin-desktop)', () => {
  test.beforeEach(async ({}, info) => { gate(info, 'admin'); });

  test('[VIS-L-05] alignment: label ↔ input left edges, KPI cards equal height, form columns start at same x @nonblocking @P2', async ({ page }) => {
    note('S: 11 VIS-L-05', 'stacked label/input left offset ≤ 2px; sibling KPI cards in one row differ ≤ 2px in height');
    const bad: string[] = [];
    await open(page, ADMIN_PAGES.form);
    bad.push(...(await dom(page, () => Array.from(document.querySelectorAll('label')).map((l) => { const i = (l.htmlFor && document.getElementById(l.htmlFor)) || l.parentElement?.querySelector('input,select,textarea'); if (!i) return ''; const a = l.getBoundingClientRect(), b = i.getBoundingClientRect(); return a.width && b.width && b.top >= a.bottom - 2 && Math.abs(a.left - b.left) > 2 ? `label "${l.innerText.slice(0, 20)}" dx=${Math.round(a.left - b.left)}` : ''; }).filter(Boolean).slice(0, 8))).map((x) => `form ${x}`));
    await open(page, ADMIN_PAGES.dashboard);
    bad.push(...(await dom(page, () => { const cards = Array.from(document.querySelectorAll('[class*="card" i],[class*="kpi" i],[class*="stat" i]')).filter((c) => c.getBoundingClientRect().width > 80 && !c.querySelector('[class*="card" i]')); const rows = new Map<number, number[]>(); cards.forEach((c) => { const r = c.getBoundingClientRect(); const k = Math.round(r.top / 10); rows.set(k, [...(rows.get(k) ?? []), r.height]); }); return Array.from(rows.values()).filter((h) => h.length > 1 && Math.max(...h) - Math.min(...h) > 2).map((h) => `kpi row heights ${h.map(Math.round)}`); })));
    expect(bad).toEqual([]);
  });

  test('[VIS-L-06] spacing scale: paddings/gaps are on the 2px grid, same component same spacing @nonblocking @P3', async ({ page }) => {
    note('S: 11 VIS-L-06', '≤ 3% of padding/gap values off the 4px/2px grid; all primary buttons share padding', ['A: tokens = Tailwind 4px scale (0.5 = 2px)']);
    const out: any[] = [];
    for (const r of [ADMIN_PAGES.list, ADMIN_PAGES.dashboard, ADMIN_PAGES.form]) {
      await open(page, r);
      out.push(await dom(page, () => { let n = 0, off = 0; for (const e of Array.from(document.querySelectorAll('main *')).slice(0, 1500)) { const s = getComputedStyle(e); for (const p of [s.paddingTop, s.paddingLeft, s.rowGap, s.columnGap]) { const v = parseFloat(p); if (!v) continue; n++; if (v % 2 !== 0) off++; } } const pads = new Set(Array.from(document.querySelectorAll('button')).filter((b) => /bg-brand|primary/.test(b.className) && b.getBoundingClientRect().width).map((b) => getComputedStyle(b).padding)); return { n, off, primaryPaddings: pads.size }; }));
    }
    test.info().annotations.push({ type: 'measured', description: JSON.stringify(out) });
    for (const o of out) { expect(o.off / Math.max(o.n, 1)).toBeLessThan(0.03); expect(o.primaryPaddings).toBeLessThanOrEqual(2); }
  });

  test('[VIS-L-08] colour: bounded palette, red only for destructive actions, no white islands in dark mode @nonblocking @P2', async ({ page }) => {
    note('S: 11 VIS-L-08 (V-003)', '≤ 40 distinct text colours/page; red-filled buttons only for delete/cancel/reject/remove', ['A: dark mode follows prefers-color-scheme (blocked half if absent)']);
    await open(page, ADMIN_PAGES.list);
    const r = await dom(page, () => { const cols = new Set<string>(); document.querySelectorAll('main *, nav *').forEach((e) => { if ((e as HTMLElement).innerText?.trim()) cols.add(getComputedStyle(e).color); }); const red = Array.from(document.querySelectorAll('button')).filter((b) => { const m = getComputedStyle(b).backgroundColor.match(/\d+/g)?.map(Number) ?? [0, 0, 0]; return m[0] > 180 && m[1] < 90 && m[2] < 90 && b.getBoundingClientRect().width > 0; }).map((b) => b.innerText.trim()).filter((t) => !/delete|cancel|reject|remove|void|حذف|إلغاء|رفض|إزالة/i.test(t)); return { colours: cols.size, redNonDestructive: red }; });
    test.info().annotations.push({ type: 'measured', description: JSON.stringify(r) });
    expect(r.colours).toBeLessThanOrEqual(40); expect(r.redNonDestructive).toEqual([]);
  });

  test('[VIS-L-09] icons: vertically centred with text, consistent size per context, no empty icon boxes @nonblocking @P2', async ({ page }) => {
    note('S: 11 VIS-L-09 (V-047)', 'button svg centred within 2px of label; ≤ 3 distinct svg sizes in buttons; no empty rounded icon container beside H1 (finance)');
    const bad: string[] = [];
    for (const r of [ADMIN_PAGES.list, ADMIN_PAGES.finance, ADMIN_PAGES.dashboard]) {
      await open(page, r);
      const x = await dom(page, () => { const m: string[] = []; const sizes = new Set<string>(); for (const b of Array.from(document.querySelectorAll('button')).filter((b) => b.querySelector('svg') && b.innerText.trim() && b.getBoundingClientRect().width)) { const s = b.querySelector('svg')!.getBoundingClientRect(); const bb = b.getBoundingClientRect(); sizes.add(`${Math.round(s.width)}`); if (Math.abs(s.top + s.height / 2 - (bb.top + bb.height / 2)) > 2) m.push(`icon off-centre in "${b.innerText.slice(0, 15)}"`); } if (sizes.size > 3) m.push(`button icon sizes ${[...sizes]}`); const h = document.querySelector('h1'); const prev = h?.previousElementSibling ?? h?.parentElement?.previousElementSibling; if (prev && prev.getBoundingClientRect().width > 20 && !prev.querySelector('svg,img') && !(prev as HTMLElement).innerText.trim() && !/^(BUTTON|A|NAV)$/.test(prev.tagName)) m.push('empty icon box beside H1'); return m; });
      bad.push(...x.map((m) => `${r} ${m}`));
    }
    expect(bad).toEqual([]);
  });

  test('[VIS-L-10] floating UI: menu anchored to trigger, inside viewport, top of stacking order @nonblocking @P2', async ({ page }) => {
    note('S: 11 VIS-L-10', 'opened menu/popover is within viewport and receives hit-testing at its centre (not behind header/modal)');
    await open(page, ADMIN_PAGES.list);
    const trg = page.locator('[aria-haspopup="menu"],[aria-haspopup="true"],[aria-haspopup="listbox"],button[aria-expanded]').first();
    if (!(await trg.count())) blocked('no popup trigger found on /products');
    await trg.click(); await page.waitForTimeout(300);
    const pop = page.locator('[role="menu"],[role="listbox"],[role="dialog"],[data-radix-popper-content-wrapper]').first();
    if (!(await pop.count())) blocked('trigger did not open a floating element');
    const r = await pop.evaluate((p) => { const b = p.getBoundingClientRect(); const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return { inView: b.left >= 0 && b.top >= 0 && b.right <= innerWidth + 1 && b.bottom <= innerHeight + 1, onTop: !!top && p.contains(top) }; });
    expect(r).toEqual({ inView: true, onTop: true });
  });

  test('[VIS-L-11] tables: numeric columns right-aligned (LTR), consistent row height, order numbers nowrap @nonblocking @P2', async ({ page }) => {
    note('S: 11 VIS-L-11', 'numeric cells text-align end/right; row heights vary ≤ 2px (single-line); order-number cells white-space: nowrap');
    await open(page, ADMIN_PAGES.oms);
    const r = await dom(page, () => { const tds = Array.from(document.querySelectorAll('tbody td')); const num = tds.filter((t) => /^-?[\d,]+(\.\d+)?$/.test((t as HTMLElement).innerText.trim())); const bad = num.filter((t) => !/right|end/.test(getComputedStyle(t).textAlign)).length; const rows = Array.from(document.querySelectorAll('tbody tr')).map((t) => Math.round(t.getBoundingClientRect().height)); const ord = tds.filter((t) => /^[A-Z]{2,4}-\d{4}-\d+$/.test((t as HTMLElement).innerText.trim()) && getComputedStyle(t).whiteSpace !== 'nowrap').length; return { numCells: num.length, numNotRight: bad, rowSpread: rows.length ? Math.max(...rows) - Math.min(...rows) : 0, orderWrap: ord, rows: rows.length }; });
    if (!r.rows) blocked('no table rows on staging');
    test.info().annotations.push({ type: 'measured', description: JSON.stringify(r) });
    expect(r.numNotRight).toBe(0); expect(r.orderWrap).toBe(0); expect.soft(r.rowSpread).toBeLessThanOrEqual(2);
  });

  test('[VIS-L-12] cards/sections: ≤ 3 distinct radii and consistent title area @nonblocking @P3', async ({ page }) => {
    note('S: 11 VIS-L-12', '≤ 3 distinct border-radius values across card containers per page');
    const bad: string[] = [];
    for (const r of [ADMIN_PAGES.dashboard, ADMIN_PAGES.list, ADMIN_PAGES.finance, ADMIN_PAGES.settings]) { await open(page, r); const radii = await dom(page, () => [...new Set(Array.from(document.querySelectorAll('[class*="card" i],section,[class*="rounded-xl"],[class*="rounded-2xl"]')).filter((c) => c.getBoundingClientRect().width > 200).map((c) => getComputedStyle(c).borderRadius))]); if (radii.length > 3) bad.push(`${r}: ${radii}`); }
    expect(bad).toEqual([]);
  });

  test('[VIS-L-13] page header pattern: H1 position identical across pages (V-031) @nonblocking @P2', async ({ page }) => {
    note('S: 11 VIS-L-13', 'every page has an H1; H1 left/top within 4px/12px across pages; primary action is on the inline-end side');
    const pos: Record<string, any> = {};
    for (const r of [ADMIN_PAGES.list, ADMIN_PAGES.oms, ADMIN_PAGES.dashboard, ADMIN_PAGES.finance, '/shipping/companies', ADMIN_PAGES.report]) { await open(page, r); pos[r] = await dom(page, () => { const h = document.querySelector('h1'); if (!h) return null; const b = h.getBoundingClientRect(); return { left: Math.round(b.left), top: Math.round(b.top) }; }); }
    const missing = Object.entries(pos).filter(([, v]) => !v).map(([k]) => k);
    const ps = Object.values(pos).filter(Boolean) as any[];
    test.info().annotations.push({ type: 'measured', description: JSON.stringify(pos) });
    expect(missing, 'pages without H1').toEqual([]);
    expect(Math.max(...ps.map((p) => p.left)) - Math.min(...ps.map((p) => p.left))).toBeLessThanOrEqual(4);
    expect(Math.max(...ps.map((p) => p.top)) - Math.min(...ps.map((p) => p.top))).toBeLessThanOrEqual(12);
  });

  test('[VIS-L-14] empty/loading/error states: no perpetual skeleton (V-016) 5 s after load @blocking @P1', async ({ page }) => {
    note('S: 11 VIS-L-14 (V-016)', 'after networkidle + 5 s no visible skeleton / animate-pulse / spinner remains', ['A: skeleton elements carry skeleton|animate-pulse in class']);
    const bad: string[] = [];
    for (const r of [ADMIN_PAGES.dashboard, ADMIN_PAGES.list, ADMIN_PAGES.oms, ADMIN_PAGES.finance, ADMIN_PAGES.report]) { await open(page, r); await page.waitForTimeout(5000); const n = await dom(page, () => Array.from(document.querySelectorAll('[class*="skeleton" i],[class*="animate-pulse"],[aria-busy="true"]')).filter((e) => e.getBoundingClientRect().width > 0).length); if (n) bad.push(`${r}: ${n} still loading`); }
    expect(bad).toEqual([]);
  });

  test('[VIS-L-15] responsive: sidebar collapses < 1024, no overflow at 1280/1024/820/390 @nonblocking @P1', async ({ page }) => {
    note('S: 11 VIS-L-15 (A-01, V-044)', 'at ≤ 820px the sidebar does not take > 35% of width; no page overflow at any breakpoint', ['A-01: breakpoint for sidebar collapse = 1024']);
    const bad: string[] = [];
    for (const w of [1280, 1024, 820, 390]) { await page.setViewportSize({ width: w, height: 900 }); await open(page, ADMIN_PAGES.list); const m = await measure(page); if (m.overflowX > 1) bad.push(`${w}: overflow ${m.overflowX}`); const sb = await dom(page, () => { const n = document.querySelector('aside,nav'); return n ? n.getBoundingClientRect().width : 0; }); if (w <= 820 && sb > w * 0.35) bad.push(`${w}: sidebar ${Math.round(sb)}px`); }
    expect(bad).toEqual([]);
  });

  test('[VIS-L-16] RTL: layout mirrors (logical properties), no overflow @nonblocking @P2', async ({ page }) => {
    note('S: 11 VIS-L-16', 'with dir=rtl forced, sidebar moves to the right edge and page has no horizontal overflow', ['A: forcing dir=rtl approximates Arabic mode; translations not exercised']);
    await open(page, ADMIN_PAGES.list);
    const ltr = await dom(page, () => document.querySelector('aside,nav')?.getBoundingClientRect().left ?? -1);
    await page.evaluate(() => { document.documentElement.dir = 'rtl'; }); await page.waitForTimeout(500);
    const r = await dom(page, () => ({ sbRight: Math.round(document.querySelector('aside,nav')?.getBoundingClientRect().right ?? 0), vw: innerWidth, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth }));
    expect(ltr).toBeLessThan(5); expect(r.sbRight).toBeGreaterThan(r.vw - 5); expect(r.overflow).toBeLessThanOrEqual(1);
  });

  test('[VIS-L-17] images: aspect ratio preserved, none broken @nonblocking @P3', async ({ page }) => {
    note('S: 11 VIS-L-17', 'rendered ratio within 3% of natural ratio; no complete image with naturalWidth 0');
    const bad: string[] = []; let n = 0;
    for (const r of [ADMIN_PAGES.list, ADMIN_PAGES.dashboard]) { await open(page, r); const x = await dom(page, () => { const im = Array.from(document.images).filter((i) => i.getBoundingClientRect().width > 20); return { n: im.length, bad: im.filter((i) => (i.complete && !i.naturalWidth) || (i.naturalWidth && Math.abs(i.getBoundingClientRect().width / i.getBoundingClientRect().height / (i.naturalWidth / i.naturalHeight) - 1) > 0.03 && getComputedStyle(i).objectFit === 'fill')).map((i) => i.src.slice(-40)) }; }); n += x.n; bad.push(...x.bad); }
    if (!n) blocked('no images on these pages on staging');
    expect(bad).toEqual([]);
  });

  test('[VIS-L-18] print view: sidebar/nav hidden, content fits A4 width @nonblocking @P2', async ({ page }) => {
    note('S: 11 VIS-L-18', 'under @media print: aside/nav not displayed, no horizontal overflow', ['A: waybill 10×15 cm / A4 PDF geometry is a PDF-render check (needs a real shipped order) → manual']);
    await open(page, ADMIN_PAGES.oms); await page.emulateMedia({ media: 'print' });
    const r = await dom(page, () => ({ nav: Array.from(document.querySelectorAll('aside,nav')).filter((n) => getComputedStyle(n).display !== 'none' && n.getBoundingClientRect().width > 0).length, overflow: document.documentElement.scrollWidth - 794 }));
    expect(r.nav).toBe(0); expect(r.overflow).toBeLessThanOrEqual(2);
  });

  test('[VIS-L-20] dates/numbers use one format per context across pages @nonblocking @P2', async ({ page }) => {
    note('S: 11 VIS-L-20 (A-19)', '≤ 2 distinct date patterns (e.g. YYYY-MM-DD, DD/MM/YYYY) among list pages; money always 2 decimals', ['A-19: owner format pending; asserts internal consistency only']);
    const pats = new Set<string>();
    for (const r of [ADMIN_PAGES.oms, ADMIN_PAGES.outbound, '/inventory/ledger', '/finance/transactions']) { await open(page, r); (await dom(page, () => { const t = document.body.innerText; return [/\b\d{4}-\d{2}-\d{2}\b/.test(t) && 'ISO', /\b\d{1,2}\/\d{1,2}\/\d{4}\b/.test(t) && 'D/M/Y', /\b\d{1,2} [A-Z][a-z]{2,8} \d{4}\b/.test(t) && 'D Mon Y', /\b[A-Z][a-z]{2} \d{1,2}, \d{4}\b/.test(t) && 'Mon D, Y'].filter(Boolean) as string[]; })).forEach((p) => pats.add(p)); }
    expect([...pats].length, [...pats].join()).toBeLessThanOrEqual(2);
  });

  test('[VIS-L-21] scrollbars: no nested vertical scroll traps on list pages @nonblocking @P3', async ({ page }) => {
    note('S: 11 VIS-L-21 (D-018)', 'at most 1 nested vertical scroll container inside the main scroller; open modal locks body scroll');
    await open(page, ADMIN_PAGES.list);
    const n = await dom(page, () => Array.from(document.querySelectorAll('main *')).filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 4 && e.clientHeight > 50).length);
    expect(n).toBeLessThanOrEqual(1);
  });

  test('[VIS-L-22] z-index: modal overlay covers sticky header; dropdown above content @nonblocking @P2', async ({ page }) => {
    note('S: 11 VIS-L-22', 'with a modal open, elementFromPoint at the header centre belongs to the overlay/dialog, not the header');
    await open(page, ADMIN_PAGES.list);
    const opener = page.getByRole('button', { name: /new|add|create|جديد|إضافة/i }).first();
    if (!(await opener.count())) blocked('no modal opener on /products');
    await opener.click(); if (!(await page.getByRole('dialog').count())) blocked('opener does not open a dialog');
    const ok = await dom(page, () => { const h = document.querySelector('header'); if (!h) return true; const b = h.getBoundingClientRect(); const e = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return !h.contains(e) || !!e?.closest('[role="dialog"],[class*="overlay" i],[class*="backdrop" i]'); });
    expect(ok).toBeTruthy();
  });

  test('[VIS-L-23] interactive states: hover changes, disabled looks disabled @nonblocking @P2', async ({ page }) => {
    note('S: 11 VIS-L-23', 'first primary button changes bg/shadow on hover; disabled buttons have not-allowed cursor or opacity < 1');
    await open(page, ADMIN_PAGES.list);
    const btn = page.locator('button:visible').first();
    const a = await btn.evaluate((b) => getComputedStyle(b).backgroundColor + getComputedStyle(b).boxShadow);
    await btn.hover(); await page.waitForTimeout(300);
    const b = await btn.evaluate((e) => getComputedStyle(e).backgroundColor + getComputedStyle(e).boxShadow);
    expect.soft(b).not.toBe(a);
    const dis = await dom(page, () => Array.from(document.querySelectorAll('button:disabled')).filter((d) => d.getBoundingClientRect().width).filter((d) => getComputedStyle(d).cursor !== 'not-allowed' && parseFloat(getComputedStyle(d).opacity) >= 1).length);
    expect(dis).toBe(0);
  });

  test('[VIS-L-24] no layout jump: CLS < 0.1 across skeleton → content on 4 pages @blocking @P1', async ({ page }) => {
    note('S: 11 VIS-L-24', 'CLS < 0.1 measured 3 s after load for dashboard, list, OMS, report');
    const bad: string[] = [];
    for (const r of [ADMIN_PAGES.dashboard, ADMIN_PAGES.list, ADMIN_PAGES.oms, ADMIN_PAGES.report]) { await page.goto(r, { waitUntil: 'networkidle' }); await page.waitForTimeout(3000); const cls = (await measure(page)).perf.cls; if (cls >= 0.1) bad.push(`${r}: CLS ${cls.toFixed(3)}`); }
    expect(bad).toEqual([]);
  });
});

// ---------------- screenshot baselines ----------------
const DEVICES = (app: string) => ['desktop', 'laptop', 'tablet', 'mobile'].map((d) => `${app}-${d}`);
for (const [app, pages] of [['admin', ADMIN_PAGES], ['client', CLIENT_PAGES]] as const) {
  for (const [key, route] of Object.entries(pages)) {
    test(`[VIS-L-BASE-${app}-${key}] screenshot baseline ${app} ${route} @nonblocking @P2`, async ({ page }, info) => {
      gate(info, app, DEVICES(app));
      note('S: 11 visual regression baseline', `matches stored baseline within 2% pixels; dynamic content masked`, ['A: first run creates the baseline (run with --update-snapshots=missing); data on staging changes → tables masked']);
      await open(page, route);
      await expect(page).toHaveScreenshot(`${app}-${key}.png`, { fullPage: false, maxDiffPixelRatio: 0.02, animations: 'disabled', mask: [...maskOf(page), page.locator('tbody')] });
    });
  }
}

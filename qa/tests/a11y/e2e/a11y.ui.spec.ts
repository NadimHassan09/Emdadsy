import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import fs from 'node:fs';
import path from 'node:path';
import { note, blocked } from '../../../lib/tags';
import { gate, open, ADMIN_PAGES, CLIENT_PAGES } from '../_ui';
import { measure } from '../../../lib/ui-checks';

// covers: A11Y-AUT-001…010, A11Y-KEY-001…010, A11Y-SR-001…007, A11Y-VIS-001…010  (read-only; desktop project unless stated)
const ROUTES = [ADMIN_PAGES.dashboard, ADMIN_PAGES.list, ADMIN_PAGES.oms, ADMIN_PAGES.form, ADMIN_PAGES.report, ADMIN_PAGES.finance];
const axeOf = (page: Page, tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']) => new AxeBuilder({ page }).withTags(tags);
const summarize = (vs: any[]) => vs.map((v) => `${v.id}(${v.nodes.length}): ${v.nodes[0]?.target?.join(' ')}`);
const focusedDesc = (page: Page) => page.evaluate(() => { const e = document.activeElement as HTMLElement | null; if (!e || e === document.body) return null; const s = getComputedStyle(e); return { tag: e.tagName, label: (e.getAttribute('aria-label') || e.innerText || e.id || '').slice(0, 30), outline: parseFloat(s.outlineWidth) || 0, outlineStyle: s.outlineStyle, shadow: s.boxShadow !== 'none', visible: e.getBoundingClientRect().width > 0 }; });
const SRC = path.resolve(__dirname, '../../../../frontend/src');

test.describe('A11Y admin', () => {
  test.beforeEach(async ({}, info) => { gate(info, 'admin'); });

  test('[A11Y-AUT-001] axe: 0 serious/critical violations per page and per open modal @blocking @P1', async ({ page }) => {
    note('S: 10 A11Y-AUT-001 (WCAG 2.1 AA)', '0 violations with impact serious|critical on 6 representative routes + one open modal', ['A: routes = dashboard, list, OMS, form, report, finance']);
    const bad: string[] = [];
    for (const r of ROUTES) { await open(page, r); const a = await axeOf(page).analyze(); bad.push(...summarize(a.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))).map((x) => `${r} ${x}`)); }
    await open(page, ADMIN_PAGES.list);
    const opener = page.getByRole('button', { name: /new|add|create|جديد|إضافة/i }).first();
    if (await opener.count()) { await opener.click(); if (await page.getByRole('dialog').count()) bad.push(...summarize((await axeOf(page).include('[role="dialog"]').analyze()).violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))).map((x) => `modal ${x}`)); }
    expect(bad).toEqual([]);
  });

  test('[A11Y-AUT-002] Lighthouse accessibility score ≥ 95 @nonblocking @P2', async () => {
    note('S: 10 A11Y-AUT-002', 'score ≥ 95', ['A: Lighthouse is not a dependency of this suite']);
    blocked('lighthouse CLI not installed in qa/ (run `npx lighthouse --only-categories=accessibility` from the owner machine)');
  });

  test('[A11Y-AUT-003] colour contrast: text ≥ 4.5:1, large ≥ 3:1 (axe color-contrast) @blocking @P1', async ({ page }) => {
    note('S: 10 A11Y-AUT-003', '0 color-contrast failures on 6 routes (grey helper text, badges, placeholders, sidebar)', ['A: axe cannot see gradients/images → manual pass for charts']);
    const bad: string[] = [];
    for (const r of ROUTES) { await open(page, r); const a = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze(); bad.push(...a.violations.flatMap((v) => v.nodes.slice(0, 5).map((n) => `${r} ${n.target.join(' ')} ${(n.any[0]?.data as any)?.contrastRatio ?? ''}`))); }
    expect(bad).toEqual([]);
  });

  test('[A11Y-AUT-004] landmarks: one main, nav, banner, skip link; one H1 per page @nonblocking @P2', async ({ page }) => {
    note('S: 10 A11Y-AUT-004 (V-031)', 'exactly 1 main, ≥1 nav, header/banner present, H1 exists, skip-to-content link', ['A: skip link = first focusable anchor with #fragment text /skip|تخطي/']);
    const bad: string[] = [];
    for (const r of ROUTES) {
      await open(page, r);
      const x = await page.evaluate(() => ({ main: document.querySelectorAll('main,[role="main"]').length, nav: document.querySelectorAll('nav,[role="navigation"]').length, banner: document.querySelectorAll('header,[role="banner"]').length, h1: document.querySelectorAll('h1').length, skip: !!Array.from(document.querySelectorAll('a[href^="#"]')).find((a) => /skip|تخطي/i.test(a.textContent || '')) }));
      if (x.main !== 1) bad.push(`${r}: main=${x.main}`); if (!x.nav) bad.push(`${r}: no nav`); if (!x.banner) bad.push(`${r}: no banner`); if (x.h1 < 1) bad.push(`${r}: no h1`); if (!x.skip) bad.push(`${r}: no skip link`);
    }
    expect(bad).toEqual([]);
  });

  test('[A11Y-AUT-005] every form control has a programmatic label; hints/errors linked by aria-describedby @nonblocking @P2', async ({ page }) => {
    note('S: 10 A11Y-AUT-005', 'axe label/select-name/aria-input-field-name pass on form pages', ['A: aria-describedby presence checked only for fields that show an error message']);
    const bad: string[] = [];
    for (const r of [ADMIN_PAGES.form, '/orders/inbound/new', '/products']) { await open(page, r); const a = await new AxeBuilder({ page }).withRules(['label', 'select-name', 'aria-input-field-name', 'label-title-only']).analyze(); bad.push(...summarize(a.violations).map((x) => `${r} ${x}`)); }
    expect(bad).toEqual([]);
  });

  test('[A11Y-AUT-006] icon-only controls have meaningful names (no [object Object], no empty) @blocking @P1', async ({ page }) => {
    note('S: 10 A11Y-AUT-006 (D-041)', 'every icon-only button/link has aria-label|title|labelledby; none contains "[object Object]"/"undefined"', ['A: sidebar collapsed state is toggled by clicking the collapse control if present']);
    const bad: string[] = [];
    for (const r of ROUTES) {
      await open(page, r);
      bad.push(...(await page.evaluate(() => Array.from(document.querySelectorAll('button,a[href],[role="button"]')).filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }).map((e) => { const n = (e.getAttribute('aria-label') || e.getAttribute('aria-labelledby') || e.getAttribute('title') || (e as HTMLElement).innerText || '').trim(); return /\[object|undefined|^null$/.test(n) || !n ? `${e.tagName}.${(e.getAttribute('class') || '').slice(0, 30)} name="${n}"` : ''; }).filter(Boolean))).map((x) => `${r} ${x}`));
    }
    expect(bad).toEqual([]);
  });

  test('[A11Y-AUT-007] tables: th scope/columnheader, accessible name, aria-sort on sortable headers @nonblocking @P2', async ({ page }) => {
    note('S: 10 A11Y-AUT-007', 'each table has aria-label/caption; headers are th/columnheader; sortable th have aria-sort');
    await open(page, ADMIN_PAGES.list);
    const r = await page.evaluate(() => Array.from(document.querySelectorAll('table')).map((t) => ({ named: !!(t.getAttribute('aria-label') || t.getAttribute('aria-labelledby') || t.querySelector('caption')), th: t.querySelectorAll('th').length, thNoScope: Array.from(t.querySelectorAll('th')).filter((h) => !h.getAttribute('scope') && h.getAttribute('role') !== 'columnheader').length, clickableHeadersNoSort: Array.from(t.querySelectorAll('th')).filter((h) => (h.querySelector('button') || h.getAttribute('onclick')) && !h.hasAttribute('aria-sort')).length })));
    if (!r.length) blocked('no table on page (empty data)');
    expect(r.filter((t) => !t.named || !t.th)).toEqual([]);
    expect.soft(r.filter((t) => t.clickableHeadersNoSort > 0)).toEqual([]);
    expect.soft(r.filter((t) => t.thNoScope > 0)).toEqual([]);
  });

  test('[A11Y-AUT-008] lang/dir update on language switch @nonblocking @P2', async ({ page }) => {
    note('S: 10 A11Y-AUT-008', '<html lang> and dir change together when UI language is switched', ['A: switcher = control named EN/AR/عربي/English']);
    await open(page, ADMIN_PAGES.dashboard);
    const before = await page.evaluate(() => [document.documentElement.lang, document.documentElement.dir]);
    const sw = page.getByRole('button', { name: /عربي|العربية|arabic|english|^en$|^ar$/i }).first();
    if (!(await sw.count())) blocked('language switcher not found');
    await sw.click(); await page.waitForTimeout(600);
    const menu = page.getByRole('menuitem').or(page.getByRole('option')).filter({ hasText: /عربي|العربية|arabic|english/i }).first();
    if (await menu.count()) await menu.click();
    await page.waitForTimeout(600);
    const after = await page.evaluate(() => [document.documentElement.lang, document.documentElement.dir]);
    expect(after.join('/')).not.toBe(before.join('/'));
    expect(after[1] === 'rtl').toBe(/^ar/.test(after[0]));
  });

  test('[A11Y-AUT-009] images have alt (decorative alt=""), QR/barcodes have a text equivalent @nonblocking @P2', async ({ page }) => {
    note('S: 10 A11Y-AUT-009', 'no <img> without alt attribute on 6 routes');
    const bad: string[] = [];
    for (const r of ROUTES) { await open(page, r); bad.push(...(await page.evaluate(() => Array.from(document.images).filter((i) => !i.hasAttribute('alt') && i.getAttribute('role') !== 'presentation').map((i) => i.src.slice(-40)))).map((x) => `${r} ${x}`)); }
    expect(bad).toEqual([]);
  });

  test('[A11Y-AUT-010] page <title> unique per route (SPA route announcement) @nonblocking @P2', async ({ page }) => {
    note('S: 10 A11Y-AUT-010', 'distinct titles across 6 routes (known: "EMDAD 3PL WMS" on every admin route)');
    const titles: Record<string, string> = {};
    for (const r of ROUTES) { await open(page, r); titles[r] = await page.title(); }
    expect(new Set(Object.values(titles)).size, JSON.stringify(titles)).toBe(ROUTES.length);
  });

  test('[A11Y-KEY-001] Tab traversal: focus visible (≥2px outline or ring), no keyboard trap @blocking @P1', async ({ page }) => {
    note('S: 10 A11Y-KEY-001 (WCAG 2.4.7/2.1.2)', 'first 40 tab stops each show an outline ≥ 2px or box-shadow ring; focus is never stuck on one element');
    const bad: string[] = []; const seen: string[] = [];
    for (const r of [ADMIN_PAGES.list, ADMIN_PAGES.form]) {
      await open(page, r); await page.locator('body').click({ position: { x: 1, y: 1 } }).catch(() => {});
      for (let i = 0; i < 40; i++) {
        await page.keyboard.press('Tab'); const f = await focusedDesc(page); if (!f) continue;
        seen.push(`${f.tag}:${f.label}`);
        if (!(f.outlineStyle !== 'none' && f.outline >= 2) && !f.shadow) bad.push(`${r} ${f.tag} "${f.label}" no visible focus`);
        if (seen.length > 5 && seen.slice(-6).every((x) => x === seen[seen.length - 1])) { bad.push(`${r} trap at ${seen[seen.length - 1]}`); break; }
      }
    }
    expect(bad).toEqual([]);
  });

  test('[A11Y-KEY-002] Ctrl+K quick jump: opens, Esc closes, focus returns; sidebar links reachable by Tab+Enter @nonblocking @P2', async ({ page }) => {
    note('S: 10 A11Y-KEY-002 (Layout.tsx Ctrl/Cmd+K handler)', 'Ctrl+K opens a dialog/combobox; Esc closes; focus returns to previous element');
    await open(page, ADMIN_PAGES.dashboard);
    await page.keyboard.press('Control+k');
    const pal = page.getByRole('dialog').or(page.getByRole('combobox')).or(page.locator('[role="search"] input')).first();
    await expect(pal).toBeVisible({ timeout: 3000 });
    await page.keyboard.press('Escape');
    await expect(pal).toBeHidden();
    expect(await page.evaluate(() => document.activeElement && document.activeElement !== document.body)).toBeTruthy();
  });

  test('[A11Y-KEY-003] combobox: ArrowDown opens, typing filters, Enter selects, Esc closes and keeps focus @nonblocking @P2', async ({ page }) => {
    note('S: 10 A11Y-KEY-003 (WAI-ARIA combobox)', 'role=combobox with aria-expanded toggling and listbox options navigable');
    await open(page, ADMIN_PAGES.form);
    const cb = page.getByRole('combobox').first();
    if (!(await cb.count())) blocked('no ARIA combobox on page (custom dropdown without role?)');
    await cb.focus(); await page.keyboard.press('ArrowDown');
    await expect(cb).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(cb).toHaveAttribute('aria-expanded', 'false'); await expect(cb).toBeFocused();
  });

  test('[A11Y-KEY-004] modal: focus moves in, is trapped, Esc closes, focus returns to opener @blocking @P1', async ({ page }) => {
    note('S: 10 A11Y-KEY-004', 'dialog role + aria-modal; focus inside; Tab ×15 stays inside; Esc closes; opener refocused');
    await open(page, ADMIN_PAGES.list);
    const opener = page.getByRole('button', { name: /new|add|create|جديد|إضافة/i }).first();
    if (!(await opener.count())) blocked('no modal opener found on /products');
    await opener.focus(); await page.keyboard.press('Enter');
    const dlg = page.getByRole('dialog').first();
    if (!(await dlg.count())) blocked('opener navigates instead of opening a modal');
    await expect(dlg).toBeVisible();
    expect(await dlg.evaluate((d) => d.contains(document.activeElement))).toBeTruthy();
    for (let i = 0; i < 15; i++) { await page.keyboard.press('Tab'); expect(await dlg.evaluate((d) => d.contains(document.activeElement)), `tab ${i} left the modal`).toBeTruthy(); }
    await page.keyboard.press('Escape'); await expect(dlg).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test('[A11Y-KEY-005] DataTable: sortable header via Enter/Space; row open via Enter @nonblocking @P2', async ({ page }) => {
    note('S: 10 A11Y-KEY-005 (DataTable.tsx aria-sort)', 'pressing Enter on a sortable header changes aria-sort');
    await open(page, ADMIN_PAGES.list);
    const th = page.locator('th[aria-sort]:not([aria-sort="none"]), th[aria-sort="none"]').first();
    if (!(await th.count())) blocked('no sortable header (aria-sort) found');
    const ctl = th.locator('button').first().or(th);
    const b = await th.getAttribute('aria-sort'); await ctl.focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(500);
    expect(await th.getAttribute('aria-sort')).not.toBe(b);
  });

  test('[A11Y-KEY-006] tabs: ArrowLeft/Right moves selection (roving tabindex) @nonblocking @P2', async ({ page }) => {
    note('S: 10 A11Y-KEY-006 (ARIA APG tabs)', 'tablist tabs react to ArrowRight with aria-selected change', ['A: tabs found on OMS list status cards or reports']);
    await open(page, ADMIN_PAGES.oms);
    const tabs = page.getByRole('tab'); if ((await tabs.count()) < 2) blocked('no role=tab widgets on page');
    await tabs.first().focus(); const sel0 = await tabs.first().getAttribute('aria-selected');
    await page.keyboard.press('ArrowRight'); await page.waitForTimeout(300);
    expect([await tabs.first().getAttribute('aria-selected'), await tabs.nth(1).getAttribute('aria-selected')].join()).not.toBe(sel0 === 'true' ? 'true,false' : 'false,false');
    expect(await tabs.nth(1).evaluate((e) => document.activeElement === e)).toBeTruthy();
  });

  test('[A11Y-KEY-007] bulk selection: header checkbox is tri-state (aria-checked=mixed / indeterminate) @nonblocking @P3', async ({ page }) => {
    note('S: 10 A11Y-KEY-007', 'selecting one row sets header checkbox indeterminate');
    await open(page, ADMIN_PAGES.oms);
    const boxes = page.locator('table input[type="checkbox"], table [role="checkbox"]'); if ((await boxes.count()) < 3) blocked('table without selection checkboxes');
    await boxes.nth(1).focus(); await page.keyboard.press('Space');
    const mixed = await boxes.first().evaluate((e) => (e as HTMLInputElement).indeterminate || e.getAttribute('aria-checked') === 'mixed');
    await page.keyboard.press('Space');
    expect(mixed).toBeTruthy();
  });

  test('[A11Y-KEY-008] QR scan modal manual-entry fallback keyboard operable @nonblocking @P2', async () => {
    note('S: 10 A11Y-KEY-008', 'manual code entry reachable and submittable by keyboard');
    blocked('needs an in-progress receiving/pick task on staging (execution panel); no read-only route opens the scan modal');
  });

  test('[A11Y-KEY-009] toasts: live region role=status/alert, not focus-stealing, keyboard dismiss @nonblocking @P2', async () => {
    note('S: 10 A11Y-KEY-009', 'ToastProvider renders role=status|alert (or aria-live) containers', ['A: static source check because triggering a toast needs a mutation']);
    const f = path.join(SRC, 'components/ToastProvider.tsx');
    if (!fs.existsSync(f)) blocked('frontend source not available on this runner');
    const src = fs.readFileSync(f, 'utf8');
    expect(/role=["'{](status|alert)|aria-live/.test(src), 'ToastProvider has no role=status/alert/aria-live').toBeTruthy();
  });

  test('[A11Y-KEY-010] keyboard shortcut Ctrl+K can be disabled / does not hijack text inputs @nonblocking @P3', async ({ page }) => {
    note('S: 10 A11Y-KEY-010 (WCAG 2.1.4)', 'a setting exists to turn the shortcut off, or the shortcut is single-modifier-safe', ['A: Ctrl+K collides with browser omnibox / SR shortcuts']);
    await open(page, '/profile');
    const txt = await page.locator('body').innerText();
    expect(/shortcut|اختصار/i.test(txt), 'no UI setting to disable keyboard shortcuts').toBeTruthy();
  });

  test('[A11Y-SR-002] list page: table has headers + name, badges have text, pagination named, live result count @nonblocking @P2', async ({ page }) => {
    note('S: 10 A11Y-SR-002', 'th present, table named, nav[aria-label] pagination, status badges with text, aria-live count');
    await open(page, ADMIN_PAGES.oms);
    const x = await page.evaluate(() => ({ th: document.querySelectorAll('th,[role="columnheader"]').length, named: !!document.querySelector('table[aria-label],table[aria-labelledby],table caption'), pager: !!document.querySelector('nav[aria-label],[role="navigation"][aria-label]'), live: !!document.querySelector('[aria-live]'), emptyBadges: Array.from(document.querySelectorAll('[class*="badge" i],[class*="chip" i],[class*="status" i]')).filter((e) => !(e as HTMLElement).innerText.trim() && !e.getAttribute('aria-label')).length }));
    expect(x.th).toBeGreaterThan(0); expect(x.emptyBadges).toBe(0);
    expect.soft(x.named, 'table has no accessible name').toBeTruthy(); expect.soft(x.pager, 'pagination nav unnamed').toBeTruthy(); expect.soft(x.live, 'no aria-live result count').toBeTruthy();
  });

  test('[A11Y-SR-003] forms: required marked, invalid state + error message announced @nonblocking @P2', async ({ page }) => {
    note('S: 10 A11Y-SR-003', 'required inputs have required/aria-required; after empty submit errors are role=alert and fields aria-invalid');
    await open(page, ADMIN_PAGES.form);
    const req = await page.locator('input[required],input[aria-required="true"],select[required]').count();
    const sub = page.locator('button[type="submit"]').first();
    if (await sub.count() && await sub.isEnabled()) { await sub.click({ timeout: 3000 }).catch(() => {}); await page.waitForTimeout(500); }
    const inv = await page.locator('[aria-invalid="true"]').count(); const alerts = await page.locator('[role="alert"]').count();
    test.info().annotations.push({ type: 'measured', description: `required=${req} invalid=${inv} alerts=${alerts}` });
    expect(req).toBeGreaterThan(0);
    expect(inv + alerts).toBeGreaterThan(0);
  });

  test('[A11Y-SR-004] dashboard charts have a text alternative or data table @nonblocking @P2', async ({ page }) => {
    note('S: 10 A11Y-SR-004', 'each svg/canvas chart has role=img + aria-label or sibling table');
    await open(page, ADMIN_PAGES.dashboard);
    const bad = await page.evaluate(() => Array.from(document.querySelectorAll('.recharts-wrapper,canvas,svg[class*="chart" i]')).filter((c) => !c.closest('[role="img"],figure') && !c.getAttribute('aria-label') && !c.getAttribute('role') && !c.parentElement?.querySelector('table')).length);
    expect(bad).toBe(0);
  });

  test('[A11Y-SR-005] status changes (realtime badge/notification count) use polite live regions @nonblocking @P2', async ({ page }) => {
    note('S: 10 A11Y-SR-005', 'header notification counter lives inside aria-live=polite / role=status');
    await open(page, ADMIN_PAGES.dashboard);
    const ok = await page.evaluate(() => !!document.querySelector('[aria-live="polite"],[role="status"]'));
    expect(ok, 'no polite live region anywhere on dashboard').toBeTruthy();
  });

  test('[A11Y-SR-006] Arabic: lang attribute + mixed Latin codes isolated (dir=ltr/bdi) @nonblocking @P3', async ({ page }) => {
    note('S: 10 A11Y-SR-006', 'in rtl pages, order-number codes (XXX-2026-00001) are inside dir=ltr or <bdi>', ['A: requires UI language = Arabic (A11Y-AUT-008 switch)']);
    await open(page, ADMIN_PAGES.oms);
    if ((await page.evaluate(() => document.documentElement.dir)) !== 'rtl') blocked('UI is not in Arabic/RTL mode on the default login (switch language not scripted)');
    const bad = await page.evaluate(() => Array.from(document.querySelectorAll('td,span,a')).filter((e) => /^[A-Z]{3}-\d{4}-\d+$/.test((e as HTMLElement).innerText?.trim() ?? '') && !e.closest('[dir="ltr"],bdi') && getComputedStyle(e).unicodeBidi === 'normal' && getComputedStyle(e).direction === 'rtl').length);
    expect(bad).toBe(0);
  });

  test('[A11Y-SR-007] inline-editable invoice cells expose role/state and announce save @nonblocking @P2', async () => {
    note('S: 10 A11Y-SR-007', 'editable cells have role=textbox/aria-readonly; save result in live region');
    blocked('needs a draft invoice with inline-editable lines on staging (editing = mutation)');
  });

  // ---------- visual accessibility ----------
  test('[A11Y-VIS-001] zoom 200% and 400% (320 CSS px reflow): no horizontal page scroll except data tables @blocking @P1', async ({ page }) => {
    note('S: 10 A11Y-VIS-001 (WCAG 1.4.10)', 'documentElement scroll overflow ≤ 1px at 640px and 320px widths for list/form/dashboard/report');
    const bad: string[] = [];
    for (const w of [640, 320]) { await page.setViewportSize({ width: w, height: 800 }); for (const r of [ADMIN_PAGES.list, ADMIN_PAGES.form, ADMIN_PAGES.dashboard, ADMIN_PAGES.report]) { await open(page, r); const o = (await measure(page)).overflowX; if (o > 1) bad.push(`${w}px ${r} +${o}px`); } }
    expect(bad).toEqual([]);
  });

  test('[A11Y-VIS-002] text spacing override (line-height 1.5, letter-spacing .12em, word-spacing .16em) causes no clipped text @nonblocking @P2', async ({ page }) => {
    note('S: 10 A11Y-VIS-002 (WCAG 1.4.12)', 'no element with overflow hidden has scrollHeight > clientHeight+2 after override');
    const bad: string[] = [];
    for (const r of [ADMIN_PAGES.list, ADMIN_PAGES.form]) {
      await open(page, r);
      await page.addStyleTag({ content: '*{line-height:1.5 !important;letter-spacing:.12em !important;word-spacing:.16em !important}' });
      bad.push(...(await page.evaluate(() => Array.from(document.querySelectorAll('button,label,th,td,a,h1,h2,h3,span')).filter((e) => { const s = getComputedStyle(e); return /hidden|clip/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 2 && e.clientHeight > 0; }).slice(0, 10).map((e) => `${e.tagName}:${(e as HTMLElement).innerText?.slice(0, 20)}`))).map((x) => `${r} ${x}`));
    }
    expect(bad).toEqual([]);
  });

  test('[A11Y-VIS-003] colour is never the only signal: status chips carry text @nonblocking @P2', async ({ page }) => {
    note('S: 10 A11Y-VIS-003 (WCAG 1.4.1)', 'every status/badge/chip element has visible text or aria-label');
    const bad: string[] = [];
    for (const r of [ADMIN_PAGES.oms, ADMIN_PAGES.outbound, ADMIN_PAGES.dashboard]) { await open(page, r); bad.push(...(await page.evaluate(() => Array.from(document.querySelectorAll('[class*="badge" i],[class*="chip" i],[class*="status" i],[class*="pill" i]')).filter((e) => e.getBoundingClientRect().width > 0 && !(e as HTMLElement).innerText.trim() && !e.getAttribute('aria-label') && !e.querySelector('[aria-label],title')).slice(0, 8).map((e) => String(e.getAttribute('class')).slice(0, 40)))).map((x) => `${r} ${x}`)); }
    expect(bad).toEqual([]);
  });

  test('[A11Y-VIS-004] prefers-reduced-motion: no infinite decorative animations @nonblocking @P3', async ({ page }) => {
    note('S: 10 A11Y-VIS-004 (WCAG 2.3.3)', 'with reduced-motion on, 0 running infinite CSS animations (spinners excluded by role=progressbar/status)');
    await page.emulateMedia({ reducedMotion: 'reduce' }); await open(page, ADMIN_PAGES.dashboard);
    const n = await page.evaluate(() => document.getAnimations().filter((a) => (a.effect?.getTiming().iterations === Infinity) && a.playState === 'running' && !((a.effect as KeyframeEffect)?.target as HTMLElement | null)?.closest('[role="progressbar"],[role="status"],[aria-busy="true"]')).length);
    expect(n).toBe(0);
  });

  test('[A11Y-VIS-005] forced-colors (high contrast): buttons keep a border/outline, focus visible @nonblocking @P3', async ({ page }) => {
    note('S: 10 A11Y-VIS-005 (WCAG 1.4.11)', 'every visible <button> has a border or outline under forced-colors:active');
    await page.emulateMedia({ forcedColors: 'active' }); await open(page, ADMIN_PAGES.list);
    const bad = await page.evaluate(() => Array.from(document.querySelectorAll('button')).filter((b) => b.getBoundingClientRect().width > 0).filter((b) => { const s = getComputedStyle(b); return parseFloat(s.borderTopWidth) === 0 && s.outlineStyle === 'none'; }).slice(0, 10).map((b) => b.innerText.slice(0, 20) || b.getAttribute('aria-label') || '(icon)'));
    expect(bad).toEqual([]);
  });

  test('[A11Y-VIS-006] dark mode: contrast passes (repeat of AUT-003) @nonblocking @P3', async ({ page }) => {
    note('S: 10 A11Y-VIS-006', 'if a dark theme exists: 0 color-contrast failures', ['A: dark mode follows prefers-color-scheme']);
    const light = await (async () => { await open(page, ADMIN_PAGES.list); return page.evaluate(() => getComputedStyle(document.body).backgroundColor); })();
    await page.emulateMedia({ colorScheme: 'dark' }); await open(page, ADMIN_PAGES.list);
    if ((await page.evaluate(() => getComputedStyle(document.body).backgroundColor)) === light) blocked('no dark theme implemented (background unchanged under prefers-color-scheme: dark)');
    const a = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
    expect(summarize(a.violations)).toEqual([]);
  });

  test('[A11Y-VIS-009] session expiry warning with extend option @nonblocking @P3', async () => {
    note('S: 10 A11Y-VIS-009 (WCAG 2.2.1)', 'a warning dialog with "stay signed in" appears before token expiry', ['A: needs waiting a full access-token TTL + idle']);
    blocked('requires idling past token TTL (≥15 min) with a dedicated session; verify manually');
  });
  test('[A11Y-VIS-010] destructive actions confirm; financial forms allow review before submit @nonblocking @P2', async () => {
    note('S: 10 A11Y-VIS-010 (WCAG 3.3.4)', 'delete/cancel/approve ask for confirmation; invoices have review step', ['A: triggering requires a mutation; suite is read-only']);
    blocked('requires mutating clicks (delete/cancel) — verify on disposable data');
  });
});

test.describe('A11Y admin mobile/tablet', () => {
  test('[A11Y-VIS-007] touch targets ≥ 44×44 on mobile (24 minimum, 44 goal) @nonblocking @P2', async ({ page }, info) => {
    gate(info, 'admin', ['admin-mobile']);
    note('S: 10 A11Y-VIS-007 (WCAG 2.5.8 / project goal 44)', 'no visible button/link/icon-button < 44px in either dimension on list pages', ['A: inline text links excluded']);
    const bad: string[] = [];
    for (const r of [ADMIN_PAGES.list, ADMIN_PAGES.oms, ADMIN_PAGES.dashboard]) { await open(page, r); bad.push(...(await page.evaluate(() => Array.from(document.querySelectorAll('button,[role="button"],[role="tab"],input[type="checkbox"],select')).filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && (r.width < 44 || r.height < 44); }).slice(0, 8).map((e) => `${e.tagName} ${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)} ${((e as HTMLElement).innerText || e.getAttribute('aria-label') || '').slice(0, 15)}`))).map((x) => `${r} ${x}`)); }
    expect(bad).toEqual([]);
  });

  test('[A11Y-VIS-008] orientation: tablet landscape and portrait both usable, no lock @nonblocking @P3', async ({ page }, info) => {
    gate(info, 'admin', ['admin-tablet']);
    note('S: 10 A11Y-VIS-008 (WCAG 1.3.4)', 'no horizontal overflow in 820×1180 and 1180×820; no orientation-lock overlay');
    const bad: string[] = [];
    for (const [w, h] of [[820, 1180], [1180, 820]]) { await page.setViewportSize({ width: w, height: h }); await open(page, ADMIN_PAGES.list); const o = (await measure(page)).overflowX; if (o > 1) bad.push(`${w}x${h} +${o}`); if (await page.getByText(/rotate your device|please rotate|أدر الجهاز/i).count()) bad.push(`${w}x${h} rotate overlay`); }
    expect(bad).toEqual([]);
  });
});

test.describe('A11Y login (unauthenticated)', () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  for (const app of ['admin', 'client'] as const) {
    test(`[A11Y-SR-001] login (${app}): fields labelled, empty-submit errors announced, show-password named @blocking @P1`, async ({ page }, info) => {
      if (info.project.name !== `${app}-desktop`) test.skip(true, 'one project per app');
      note('S: 10 A11Y-SR-001', 'email+password have accessible names; error container role=alert after empty submit; axe 0 serious on /login', ['A: Arabic pass is a manual screen-reader task; this checks structure only']);
      await page.goto('/login', { waitUntil: 'networkidle' }); await page.locator('input').first().waitFor({ timeout: 15000 }).catch(() => {});
      const names = await page.evaluate(() => Array.from(document.querySelectorAll('input:not([type=hidden]):not([type=checkbox])')).map((i) => (i as HTMLInputElement).labels?.[0]?.innerText || i.getAttribute('aria-label') || i.getAttribute('aria-labelledby') || ''));
      expect(names.length).toBeGreaterThan(1); expect(names.filter((n) => !n.trim())).toEqual([]);
      await page.locator('button[type="submit"]').first().click(); await page.waitForTimeout(500);
      expect.soft(await page.locator('[role="alert"],[aria-live="assertive"],input:invalid').count(), 'validation errors not announced').toBeGreaterThan(0);
      const a = await axeOf(page).analyze();
      expect(summarize(a.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? '')))).toEqual([]);
    });
  }
});

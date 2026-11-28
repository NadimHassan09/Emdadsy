import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { note, blocked } from '../../lib/tags';
import { measure, type UiReport } from '../../lib/ui-checks';

// covers: VIS-L-01, VIS-L-02, VIS-L-03, VIS-L-04, VIS-L-07, VIS-L-19, PERF-UI-001, PERF-UI-002, A11Y-VIS-*, A11Y-SR-*, UX-EL-*
type Pg = { app: 'admin' | 'client'; route: string; kind: string };
const PAGES: Pg[] = JSON.parse(fs.readFileSync(path.join(__dirname, '../../data/pages.json'), 'utf8'));
const STATIC = PAGES.filter((p) => !p.route.includes(':') && p.kind !== 'redirect' && p.route !== '/login');
const hasLogin = (app: string) => { try { return !!(c=>c.cookies?.length||c.origins?.length)(JSON.parse(fs.readFileSync(`.auth/${app}.json`, 'utf8'))); } catch { return false; } };

for (const p of STATIC) {
  test.describe(`LAYOUT ${p.app} ${p.route}`, () => {
    test.describe.configure({ mode: 'serial' });
    let rep: UiReport; let axe: any;
    const slug = p.route.replace(/\W+/g, '_');

    test.beforeEach(async ({ page }, info) => {
      if (info.project.metadata.app !== p.app) test.skip(true, 'other app');
      if (!hasLogin(p.app)) blocked('no UI login state (QA creds missing)');
      if (!rep) {
        await page.goto(p.route, { waitUntil: 'networkidle' });
        rep = await measure(page);
        axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
      }
    });

    test(`[VIS-L-01-${p.app}-${slug}] no horizontal page scroll @blocking @P1`, async () => {
      note('S: 11 VIS-L-01', 'scrollWidth − clientWidth ≤ 1px');
      expect(rep.overflowX).toBeLessThanOrEqual(1);
    });
    test(`[VIS-L-02-${p.app}-${slug}] no interactive element clipped by the viewport @blocking @P1`, async () => {
      note('S: 11 VIS-L-02', 'no control outside the viewport edges (except inside scrollers)');
      expect(rep.clipped).toEqual([]);
    });
    test(`[VIS-L-03-${p.app}-${slug}] no overlapping buttons/links/tabs @blocking @P1`, async () => {
      note('S: 11 VIS-L-03 (V-022, V-030)', 'no bounding-box intersections > 4px');
      expect(rep.overlaps).toEqual([]);
    });
    test(`[VIS-L-04-${p.app}-${slug}] buttons in one row share the same baseline @nonblocking @P2`, async () => {
      note('S: owner (button misalignment)', 'sibling buttons’ tops differ ≤ 1.5px');
      expect(rep.rowMisaligned).toEqual([]);
    });
    test(`[VIS-L-07-${p.app}-${slug}] no text below 11.5px @nonblocking @P3`, async () => {
      note('S: 11 VIS-L-07', 'min font ≥ 12px (tolerance 0.5)');
      expect(rep.tinyText).toEqual([]);
    });
    test(`[VIS-L-19-${p.app}-${slug}] no technical text (UUID/NaN/undefined/ENUM_NAME) visible @blocking @P1`, async () => {
      note('S: 11 VIS-L-19', 'none visible');
      expect(rep.techText).toEqual([]);
    });
    test(`[UX-EL-ZERO-${p.app}-${slug}] number inputs are not pre-filled with 0 @nonblocking @P2`, async () => {
      note('S: owner UX (0-prefilled numbers)', 'none');
      expect(rep.zeroPrefilled).toEqual([]);
    });
    test(`[A11Y-VIS-AXE-${p.app}-${slug}] axe WCAG2A/AA: no serious/critical violations @nonblocking @P2`, async () => {
      note('S: 10 a11y', 'no violations with impact serious|critical');
      const bad = (axe.violations as any[]).filter((v) => ['serious', 'critical'].includes(v.impact)).map((v) => `${v.id}(${v.nodes.length})`);
      expect(bad).toEqual([]);
    });
    test(`[A11Y-SR-NAME-${p.app}-${slug}] every control has an accessible name @nonblocking @P2`, async () => {
      note('S: 10 SR', 'none unlabeled');
      expect(rep.unlabeled).toEqual([]);
    });
    test(`[PERF-UI-001-${p.app}-${slug}] load budget: LCP ≤ 4s, CLS < 0.1 @nonblocking @P2`, async () => {
      note('S: 08 PERF-UI-001', 'LCP ≤ 4000ms and CLS < 0.1 (single-run Playwright proxy for Lighthouse)');
      expect(rep.perf.cls).toBeLessThan(0.1);
      expect(rep.perf.lcp).toBeLessThanOrEqual(4000);
    });
    test(`[PERF-UI-002-${p.app}-${slug}] no N+1: same endpoint ≤ 5 calls @blocking @P1`, async () => {
      note('S: 08 PERF-UI-002', 'no endpoint called > 5 times on load');
      const worst = Object.entries(rep.requests.byEndpoint).filter(([, n]) => n > 5);
      expect(worst).toEqual([]);
    });
    test(`[UX-RTL-${p.app}-${slug}] page has lang/dir set consistently @nonblocking @P3`, async () => {
      note('S: 12 RTL', 'dir ∈ {ltr,rtl}; lang non-empty');
      expect(['ltr', 'rtl']).toContain(rep.dir);
      expect(rep.lang.length).toBeGreaterThan(0);
    });
  });
}

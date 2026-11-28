import type { Page } from '@playwright/test';

/** One in-page measurement pass → plain JSON so many tests (VIS/A11Y/UX/PERF) can assert slices of it. */
export type UiReport = {
  overflowX: number;
  clipped: string[];            // VIS-L-02
  overlaps: string[];           // VIS-L-03
  rowMisaligned: string[];      // VIS-L-04
  tinyText: string[];           // VIS-L-07 (< 12px)
  tinyTargets: string[];        // A11Y touch targets < 24px (WCAG 2.2 min) – 44 on mobile reported separately
  techText: string[];           // VIS-L-19
  zeroPrefilled: string[];      // UX: number inputs pre-filled with 0
  unlabeled: string[];          // A11Y: inputs/buttons without accessible name
  latinInArabic: number;        // RTL: untranslated words ratio-ish (count of long Latin words) when dir=rtl
  requests: { total: number; byEndpoint: Record<string, number> };
  perf: { lcp: number; cls: number; domContentLoaded: number; load: number };
  dir: string; lang: string;
};

export async function measure(page: Page): Promise<UiReport> {
  return page.evaluate(() => {
    const vis = (el: Element) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
    const name = (el: Element) => `${el.tagName.toLowerCase()}${(el as HTMLElement).id ? '#' + (el as HTMLElement).id : ''}[${(el.textContent || (el as HTMLInputElement).placeholder || el.getAttribute('aria-label') || '').trim().slice(0, 24)}]`;
    const vw = document.documentElement.clientWidth;
    const interactive = Array.from(document.querySelectorAll('a[href],button,input,select,textarea,[role="button"],[role="tab"]')).filter(vis);
    const clipped: string[] = []; const tinyTargets: string[] = []; const unlabeled: string[] = [];
    for (const el of interactive) {
      const r = el.getBoundingClientRect();
      if ((r.right > vw + 1 || r.left < -1) && !el.closest('[class*="overflow-x"],[class*="overflow-auto"],table')) clipped.push(name(el));
      if ((r.width < 24 || r.height < 24) && !(el as HTMLInputElement).type?.match(/checkbox|radio|hidden/)) tinyTargets.push(`${name(el)} ${Math.round(r.width)}x${Math.round(r.height)}`);
      const acc = el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || (el as HTMLElement).innerText?.trim() || (el as HTMLInputElement).placeholder || (el as HTMLInputElement).labels?.[0]?.innerText || el.getAttribute('title') || el.querySelector('img[alt]')?.getAttribute('alt');
      if (!acc && (el as HTMLInputElement).type !== 'hidden') unlabeled.push(name(el));
    }
    const overlaps: string[] = [];
    const btns = interactive.filter((e) => e.matches('button,a[href],[role="button"],[role="tab"]')).slice(0, 120);
    for (let i = 0; i < btns.length; i++) for (let j = i + 1; j < btns.length; j++) {
      if (btns[i].contains(btns[j]) || btns[j].contains(btns[i])) continue;
      const a = btns[i].getBoundingClientRect(), b = btns[j].getBoundingClientRect();
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (w > 4 && h > 4) overlaps.push(`${name(btns[i])} × ${name(btns[j])}`);
    }
    const rowMisaligned: string[] = [];
    const groups = new Map<Element, Element[]>();
    for (const b of btns) { const p = b.parentElement; if (p) groups.set(p, [...(groups.get(p) ?? []), b]); }
    for (const [p, list] of groups) {
      if (list.length < 2) continue;
      const rs = list.map((x) => x.getBoundingClientRect());
      const sameRow = rs.every((r) => Math.abs(r.top + r.height / 2 - (rs[0].top + rs[0].height / 2)) < rs[0].height);
      if (!sameRow) continue;
      const tops = rs.map((r) => r.top), hs = rs.map((r) => r.height);
      if (Math.max(...tops) - Math.min(...tops) > 1.5 && Math.max(...hs) - Math.min(...hs) < 1.5) rowMisaligned.push(`${name(p)}: tops differ ${(Math.max(...tops) - Math.min(...tops)).toFixed(1)}px`);
    }
    const tinyText: string[] = [];
    for (const el of Array.from(document.querySelectorAll('p,span,td,th,label,a,button,li,div')).slice(0, 1500)) {
      if (!el.childNodes.length || !Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent?.trim())) continue;
      if (!vis(el)) continue;
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (fs < 11.5) tinyText.push(`${name(el)} ${fs}px`);
    }
    const text = document.body.innerText;
    const techText = Array.from(new Set(text.match(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\[object Object\]|\bundefined\b|\bNaN\b|\bnull\b(?!\s*\))|\b[A-Z]+_[A-Z_]{3,}\b/g) ?? []));
    const zeroPrefilled = Array.from(document.querySelectorAll('input[type="number"],input[inputmode="decimal"],input[inputmode="numeric"]')).filter(vis)
      .filter((i) => (i as HTMLInputElement).value === '0').map(name);
    const dir = document.documentElement.dir || getComputedStyle(document.body).direction;
    const latinInArabic = dir === 'rtl' ? (text.match(/\b[A-Za-z]{5,}\b/g) ?? []).length : 0;
    const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
    const byEndpoint: Record<string, number> = {};
    for (const e of entries.filter((x) => /\/api\//.test(x.name))) { const k = new URL(e.name).pathname.replace(/[0-9a-f-]{8,}/g, ':id'); byEndpoint[k] = (byEndpoint[k] ?? 0) + 1; }
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    const lcp = (performance.getEntriesByType('largest-contentful-paint').pop() as any)?.startTime ?? 0;
    const cls = (performance.getEntriesByType('layout-shift') as any[]).filter((e) => !e.hadRecentInput).reduce((s, e) => s + e.value, 0);
    return {
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      clipped, overlaps, rowMisaligned, tinyText: tinyText.slice(0, 30), tinyTargets: tinyTargets.slice(0, 30), techText, zeroPrefilled, unlabeled: unlabeled.slice(0, 30),
      latinInArabic, requests: { total: entries.length, byEndpoint }, dir, lang: document.documentElement.lang,
      perf: { lcp, cls, domContentLoaded: nav?.domContentLoadedEventEnd ?? 0, load: nav?.loadEventEnd ?? 0 },
    };
  });
}

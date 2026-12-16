import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Hand-written fixes on top of the generated Emdad v5 stylesheet (`shared/ds5/ds5-fixes.css`), from the
 * client's report (2026-12-11) and staging measurements (2026-12-12):
 * - icons inside buttons sat ABOVE the label (order page: Edit, Waybill), on every screen size: the
 *   shared Button wraps icon + label in one inline <span> and Tailwind makes every <svg> a block;
 * - the notification count covered 60% of the bell icon;
 * - DS5 asked for 'IBM Plex Sans Arabic', which no app loads, so Arabic fell back to the phone's
 *   system font without the 110% size the apps give their own face ('EMDAD Arabic');
 * - on phones the text was small next to desktop-size buttons, cards and the AI bubble.
 */
const root = process.cwd();
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');
const fixes = () => read('../shared/ds5/ds5-fixes.css');
const flat = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ');
/** The body of the first `@media (max-width: 767px)` block. */
const mobile = (css: string) => {
  const s = flat(css);
  const start = s.indexOf('@media (max-width: 767px) {');
  if (start < 0) return '';
  let depth = 0;
  for (let i = s.indexOf('{', start); i < s.length; i += 1) {
    if (s[i] === '{') depth += 1;
    if (s[i] === '}') { depth -= 1; if (depth === 0) return s.slice(start, i + 1); }
  }
  return '';
};
const rule = (css: string, selector: string) => {
  const m = flat(css).match(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`));
  return m ? m[1] : '';
};
const px = (decl: string, prop: string) => Number(decl.match(new RegExp(`(?:^|;|\\s)${prop}:\\s*(-?[\\d.]+)px`))?.[1]);

describe('F1 — the fixes load after the generated DS5 stylesheet (both portals import @ds)', () => {
  it('ui/index.ts imports ds5-fixes.css right after ds5.css', () => {
    const idx = read('../shared/design-system-next/ui/index.ts');
    const a = idx.indexOf("import '../../ds5/ds5.css';");
    const b = idx.indexOf("import '../../ds5/ds5-fixes.css';");
    expect(a).toBeGreaterThanOrEqual(0);
    expect(b).toBeGreaterThan(a);
  });

  it('the generated ds5.css itself is not edited for these fixes', () => {
    expect(read('../shared/ds5/ds5.css')).toMatch(/^\/\* GENERATED from the Emdad v5 design system/);
  });
});

describe('F2 — icons sit on the label line, inside the button, on every screen size', () => {
  it('the span that holds icon + label lays them out in a row, centred, with the button gap', () => {
    const d = rule(fixes(), '.ed-btn > span');
    expect(d).toMatch(/display:\s*inline-flex/);
    expect(d).toMatch(/align-items:\s*center/);
    expect(d).toMatch(/gap:\s*inherit/);
  });

  it('this is not only a phone rule (the order page breaks on desktop too)', () => {
    expect(mobile(fixes())).not.toMatch(/\.ed-btn > span\s*\{/);
  });

  it('icons never shrink and Font Awesome glyphs centre on the line', () => {
    expect(flat(fixes())).toMatch(/\.ed-btn svg[^{]*\{[^}]*flex:\s*none/);
    expect(flat(fixes())).toMatch(/i\[class\*="fa-"\][^{]*\{[^}]*line-height:\s*1/);
  });

  it('the notification count moves to the outer corner instead of covering the bell', () => {
    const d = rule(fixes(), '.ed-iconbtn > .ed-count');
    expect(px(d, 'top')).toBeLessThanOrEqual(0);
    expect(d).toMatch(/box-shadow:\s*0 0 0 2px var\(--ed-surface\)/);
  });
});

describe('F3 — DS5 uses the Arabic face the apps actually load', () => {
  it("--ed-font-sans and --ed-font-arabic name 'EMDAD Arabic', never the unloaded 'IBM Plex Sans Arabic'", () => {
    const d = rule(fixes(), ':root');
    expect(d).toMatch(/--ed-font-sans:\s*Inter,\s*'EMDAD Arabic'/);
    expect(d).toMatch(/--ed-font-arabic:\s*'EMDAD Arabic',\s*Inter/);
    expect(d).not.toMatch(/IBM Plex Sans Arabic/);
  });
});

describe('F4 — on phones the text grows and the controls tighten, so they are in proportion', () => {
  it('base DS5 text is 15px and small labels are at least 13px', () => {
    const m = mobile(fixes());
    expect(px(rule(m, '.ed-scope'), 'font-size')).toBe(15);
    for (const sel of ['.ed-label', '.ed-table th', '.ed-statcard-label', '.ed-pill', '.ed-tab']) {
      expect(m, sel).toContain(sel);
    }
    expect(m).toMatch(/font-size:\s*13px/);
  });

  it('buttons are lower than desktop (36px) but stay easy to tap (≥ 30px), inputs keep 16px text (no iOS zoom)', () => {
    const m = mobile(fixes());
    const btn = px(rule(m, '.ed-btn'), 'height');
    expect(btn).toBeLessThan(36);
    expect(btn).toBeGreaterThanOrEqual(32);
    expect(px(rule(m, '.ed-btn-sm'), 'height')).toBeGreaterThanOrEqual(30);
    expect(m).toMatch(/\.ed-input, \.ed-select, \.ed-textarea \{[^}]*font-size:\s*16px/);
  });

  it('tabs stay on one row and scroll sideways instead of wrapping into a giant oval', () => {
    const d = rule(mobile(fixes()), '.ed-tabs');
    expect(d).toMatch(/flex-wrap:\s*nowrap/);
    expect(d).toMatch(/overflow-x:\s*auto/);
  });

  // Owner 2026-12-16: the phone status cards had become too small ("make them a little bigger, a
  // more pleasant way of viewing them"). The count is larger than on desktop, the label readable,
  // and the label still never forces two empty lines.
  it('status cards on phones: a large count, a readable label, a roomy card', () => {
    const m = mobile(fixes());
    expect(px(rule(m, '.ed-statcard-count'), 'font-size')).toBeGreaterThanOrEqual(24);
    expect(px(rule(m, '.ed-statcard-label'), 'font-size')).toBeGreaterThanOrEqual(14);
    expect(px(rule(m, '.ed-statcard-icon'), 'width')).toBeGreaterThanOrEqual(30);
    expect(px(rule(m, '.ed-statcard-icon'), 'width')).toBeLessThanOrEqual(32);
    expect(rule(m, '.ed-statcard-label')).toMatch(/min-height:\s*0/);
  });

  // Owner 2026-12-16 (option A): phones have no floating AI bubble any more; the assistant opens
  // from a top-bar icon as a full-screen sheet. So no bottom padding is reserved, and the sheet
  // covers the whole screen with no rounded card edges.
  it('the AI assistant opens as a full-screen sheet, with no room reserved for a bubble', () => {
    const m = mobile(fixes());
    const sheet = rule(m, '.ed-assist.ed-assist-sheet');
    expect(sheet).toMatch(/inset:\s*0/);
    expect(sheet).toMatch(/height:\s*100dvh/);
    expect(sheet).toMatch(/border-radius:\s*0/);
    expect(m).not.toMatch(/\.ed-main\s*\{[^}]*padding-bottom/);
  });
});

describe('F5 — Tailwind pages: the 14px compact root grows to 15px on phones only', () => {
  it('globals.css keeps 14px and adds a 767px rule with 15px', () => {
    const g = flat(read('../shared/design-system-next/globals.css'));
    expect(g).toMatch(/html \{[^}]*font-size: 14px/);
    expect(mobile(read('../shared/design-system-next/globals.css'))).toMatch(/html \{[^}]*font-size: 15px/);
  });
});

describe('F-CHIP — a long filter chip is cut with "…" instead of spilling out (owner 2026-12-16)', () => {
  it('the chip has a width limit and hides what does not fit', () => {
    const d = rule(fixes(), '.ed-chip');
    expect(d).toMatch(/max-width:\s*min\(100%,\s*320px\)/);
    expect(d).toMatch(/overflow:\s*hidden/);
  });

  it('the chip text stays on one line with an ellipsis, and the remove button never shrinks', () => {
    const t = rule(fixes(), '.ed-chip-text');
    expect(t).toMatch(/white-space:\s*nowrap/);
    expect(t).toMatch(/text-overflow:\s*ellipsis/);
    expect(rule(fixes(), '.ed-chip-x')).toMatch(/flex-shrink:\s*0/);
  });

  it('the FilterBar wraps the chip text and shows the full value as a tooltip', () => {
    const src = read('../shared/ds5/components.tsx');
    expect(src).toContain('className="ed-chip" title={`${c.label}: ${c.value}`}');
    expect(src).toContain('<span className="ed-chip-text">{c.label}: <b>{c.value}</b></span>');
  });
});

describe('F-STATCARD — a big count never pushes the icon out of the status card (owner 2026-12-16)', () => {
  it('long counts are smaller and the top row wraps instead of overflowing', () => {
    expect(rule(fixes(), '.ed-statcard-top')).toMatch(/flex-wrap:\s*wrap/);
    expect(fixes()).toMatch(/\.ed-statcard\s*\{\s*overflow:\s*hidden;?\s*\}/);
    expect(rule(fixes(), '.ed-statcard[data-count-size="md"] .ed-statcard-count')).toMatch(/font-size:\s*18px/);
    expect(rule(fixes(), '.ed-statcard[data-count-size="sm"] .ed-statcard-count')).toMatch(/font-size:\s*15px/);
  });
});

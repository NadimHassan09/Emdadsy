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
  // 2026-12-17: the stepped sizes (18px / 15px by character count) were replaced by a size taken from the
  // card's own width, which holds on every phone width and digit font (direction B).
  it('the card is a size container and the count is sized from its width and length, never past one line', () => {
    // The bare rule (not a scoped one that ends with the same selector).
    expect(flat(fixes())).toMatch(/\}\s*\.ed-statcard-top\s*\{[^}]*flex-wrap:\s*wrap/);
    expect(fixes()).toMatch(/\.ed-statcard\s*\{\s*overflow:\s*hidden;?\s*\}/);
    expect(rule(fixes(), '.ed-statcards[data-layout="tiles"] .ed-statcard')).toMatch(/container-type:\s*inline-size/);
    const count = rule(fixes(), '.ed-statcards[data-layout="tiles"] .ed-statcard-count');
    expect(count).toMatch(/font-size:\s*min\(24px,\s*calc\(100cqi \/ \(var\(--n\) \* 0\.64\)\)\)/);
    expect(count).toMatch(/white-space:\s*nowrap/);
    expect(fixes()).not.toMatch(/data-count-size/);
  });
});

describe('F-STATCARD-B — icon-led status tiles (owner 2026-12-17, direction B)', () => {
  const tiles = (sel = '') => rule(fixes(), `.ed-statcards[data-layout="tiles"]${sel}`);

  it('phones: three tiles a row, the "all" card wide on top', () => {
    const m = mobile(fixes());
    expect(rule(m, '.ed-statcards[data-layout="tiles"]')).toMatch(/grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/);
    expect(rule(m, '.ed-statcards[data-layout="tiles"] .ed-statcard[data-summary="true"]')).toMatch(/grid-column:\s*1 \/ -1/);
  });

  it('the desktop grid applies only from 768px, so it never overrides the phone\'s three columns', () => {
    // Chrome check 2026-12-17: a later same-specificity desktop rule made phones show 2 a row.
    const f = flat(fixes());
    expect(f).toMatch(/@media \(min-width: 768px\) \{ \.ed-statcards\[data-layout="tiles"\] \{ grid-template-columns: repeat\(auto-fit, minmax\(128px, 1fr\)\); \} \}/);
    expect(f.replace(/@media \(min-width: 768px\) \{[^{}]*\{[^}]*\} \}/g, '')).not.toMatch(/\.ed-statcards\[data-layout="tiles"\] \{ grid-template-columns: repeat\(auto-fit/);
  });

  it('the icon comes first and large; its square, glyph and the number take the tile colours (F-STATCARD-C)', () => {
    // 2026-12-19: the solid square + white glyph of 17 Dec was replaced by the client's soft square.
    expect(tiles(' .ed-statcard-top')).toMatch(/flex-direction:\s*column/);
    const icon = tiles(' .ed-statcard-icon');
    expect(icon).toMatch(/order:\s*-1/);
    expect(px(icon, 'width')).toBeGreaterThanOrEqual(44);
    expect(icon).toMatch(/background:\s*var\(--tile-box\)/);
    expect(icon).toMatch(/color:\s*var\(--tile-icon\)/);
    expect(icon).not.toMatch(/color:\s*#fff/);
    expect(tiles(' .ed-statcard-count')).toMatch(/color:\s*var\(--tile-num\)/);
  });

  it('a zero steps back in grey; the summary card keeps a neutral number', () => {
    expect(tiles(' .ed-statcard[data-zero="true"] .ed-statcard-count')).toMatch(/color:\s*var\(--ed-text-subtle\)/);
    // The summary card is the neutral tone: its number is the neutral --tile-num (#21253d in light).
    expect(flat(fixes())).toMatch(
      /\.ed-statcards\[data-layout="tiles"\] \.ed-statcard\[data-summary="true"\] \.ed-statcard-count \{ color: var\(--tile-num\); \}/,
    );
  });

  it('F-STATCARD-C: every status has the client\'s exact square, glyph and number colours (light theme)', () => {
    // Client-approved image, 2026-12-19, sampled pixel by pixel: [square, glyph, number].
    const APPROVED: Record<string, [string, string, string]> = {
      warning: ['#fdeac8', '#d08d36', '#c1802d'],
      orange: ['#fedeca', '#cf7247', '#be5327'],
      blue: ['#d4defa', '#4054a6', '#344596'],
      teal: ['#cbeeee', '#2c8182', '#21747a'],
      info: ['#ccebf8', '#2f7ba0', '#1f76a0'],
      success: ['#cff2da', '#409265', '#29764e'],
      fuchsia: ['#f3d2e9', '#9e447e', '#862c68'],
      violet: ['#e5d4f5', '#693d9a', '#4b2783'],
      danger: ['#fad4d6', '#aa3b47', '#a6253a'],
      neutral: ['#ffffff', '#777983', '#21253d'],
    };
    const f = flat(fixes());
    for (const [tone, [box, icon, num]] of Object.entries(APPROVED)) {
      expect(f).toContain(
        `.ed-statcards[data-layout="tiles"] .ed-statcard[data-tone="${tone}"] { --tile-box: ${box}; --tile-icon: ${icon}; --tile-num: ${num}; }`,
      );
    }
  });

  it('F-STATCARD-C: the neutral square is white with a grey outline; no coloured shadow under any square', () => {
    const f = flat(fixes());
    expect(f).toMatch(/\.ed-statcards\[data-layout="tiles"\] \.ed-statcard\[data-tone="neutral"\] \.ed-statcard-icon \{ box-shadow: inset 0 0 0 1px #e4e5ea; \}/);
    expect(tiles(' .ed-statcard-icon')).toMatch(/box-shadow:\s*none/);
  });

  it('F-STATCARD-C: dark theme keeps the soft square in its own dark colours (no light hexes on a dark card)', () => {
    expect(flat(fixes())).toMatch(
      /html\.dark \.ed-statcards\[data-layout="tiles"\] \.ed-statcard \{ --tile-box: color-mix\(in srgb, var\(--ed-tone-fg\) 18%, var\(--ed-surface\)\); --tile-icon: var\(--ed-tone-fg\); --tile-num: var\(--ed-tone-fg\); \}/,
    );
  });

  it('F-STATCARD-C: a selected tile is outlined and its name coloured with the tile colours', () => {
    const pressed = tiles(' .ed-statcard[aria-pressed="true"]');
    expect(pressed).toMatch(/border-color:\s*var\(--tile-icon\)/);
    // A soft inner ring (35% of the glyph colour): the solid 2px outline looked heavy next to the soft colours.
    expect(pressed).toMatch(/box-shadow:\s*inset 0 0 0 1px color-mix\(in srgb, var\(--tile-icon\) 35%, transparent\)/);
    expect(tiles(' .ed-statcard[aria-pressed="true"] .ed-statcard-label')).toMatch(/color:\s*var\(--tile-num\)/);
  });

  it('only the tiles change: the hand-written option cards (inbound / outbound create) keep their look', () => {
    // Every new rule is scoped to the tile strip; no bare .ed-statcard-icon rule paints it in the tone colour,
    // and no tile colour variable is set outside the tile strip.
    const f = flat(fixes());
    expect(f).not.toMatch(/(^|\}\s*)\.ed-statcard-icon\s*\{[^}]*var\(--ed-tone-fg\)/);
    expect(f).not.toMatch(/(^|\}\s*)\.ed-statcard\[data-tone="[a-z]+"\]\s*\{[^}]*--tile-/);
  });
});

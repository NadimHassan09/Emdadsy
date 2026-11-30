import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * M2-02a part 2: client portal fonts, spacing, layout shell and design-v2 → @ds.
 * Arabic never got a real Arabic face (body forced the Latin stack, the portal forced Inter with
 * negative tracking), table headers and icons were pinned left in RTL, and design-v2 bridges,
 * dead CSS and hard-coded colours were left over.
 */
const root = process.cwd();
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');
const css = () => read('src/index.css');
const fontCss = () => read('src/styles/arabic-font.css');

/** Pages / components restyled later in PR 2b (after Member 1 work): not touched here. */
const PR_2B = /(CreateEcommerceOrderPage|EcommerceOrderDetailPage|BillingPage|ClientShipmentMovementPanel|ClientOrderTrackingPanel)\.tsx$/;

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.tsx') ? [p] : [];
  });

describe('T1 — the portal does not force Inter or tracking on Arabic', () => {
  it('no hard-coded Inter-only font-family in the client CSS', () => {
    expect(css()).not.toMatch(/font-family:\s*'Inter',\s*system-ui/);
  });

  it('negative letter-spacing only applies to left-to-right text', () => {
    const rules = [...css().matchAll(/([^{}]+)\{[^}]*letter-spacing:\s*-[^;]+;[^}]*\}/g)].map((m) => m[1].trim());
    expect(rules.length).toBeGreaterThan(0);
    for (const selector of rules) expect(selector).toMatch(/:not\(\[dir='rtl'\]\)/);
  });
});

describe('T2 — the Arabic face is self-hosted and sized to sit with Inter', () => {
  const faces = () => [...fontCss().matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1]);

  it('four weights (400, 500, 600, 700)', () => {
    const weights = faces().map((f) => f.match(/font-weight:\s*(\d+)/)?.[1]).sort();
    expect(weights).toEqual(['400', '500', '600', '700']);
  });

  it('each face: Arabic letters only, 110% size, swap, one family name', () => {
    for (const face of faces()) {
      expect(face).toMatch(/font-family:\s*'EMDAD Arabic'/);
      expect(face).toMatch(/unicode-range:[^;]*U\+0600-06FF/);
      expect(face).not.toMatch(/unicode-range:[^;]*U\+0000/);
      expect(face).toMatch(/size-adjust:\s*110%/);
      expect(face).toMatch(/font-display:\s*swap/);
    }
  });

  it('every font file it points to exists in the installed package', () => {
    const urls = faces().flatMap((f) => [...f.matchAll(/url\('([^']+)'\)/g)].map((m) => m[1]));
    expect(urls.length).toBeGreaterThanOrEqual(4);
    for (const url of urls) expect(existsSync(resolve(root, 'node_modules', url))).toBe(true);
  });

  it('the font CSS is loaded by index.css', () => {
    expect(css()).toMatch(/@import '\.\/styles\/arabic-font\.css';/);
  });
});

describe('T3 — one font stack: Inter for Latin and digits, then the Arabic face', () => {
  it('both the sans and arabic tokens use Inter, then EMDAD Arabic', () => {
    expect(css()).toMatch(/--font-sans:\s*'Inter',\s*'EMDAD Arabic',/);
    expect(css()).toMatch(/--font-arabic:\s*'Inter',\s*'EMDAD Arabic',/);
  });

  it('tailwind config does not override the preset font', () => {
    expect(read('tailwind.config.js')).not.toMatch(/fontFamily/);
  });
});

describe('T4 — dead template CSS is gone', () => {
  it('style.css removed and never imported', () => {
    expect(existsSync(resolve(root, 'src/style.css'))).toBe(false);
    for (const f of walk(resolve(root, 'src'))) expect(readFileSync(f, 'utf8')).not.toMatch(/['"]\.\.?\/(?:.*\/)?style\.css['"]/);
  });

  it('unused .glass / .tab-active / .input-premium rules removed', () => {
    expect(css()).not.toMatch(/\.glass\b|\.tab-active\b|\.input-premium\b/);
  });
});

describe('T5 — design-v2 bridges replaced by @ds', () => {
  const removed = ['Badge.tsx', 'Card.tsx', 'IconButton.tsx', 'ListPageHeader.tsx', 'TableFooterPagination.tsx', 'useDebouncedValue.tsx', 'cx.ts', 'statusMeta.ts'];
  const keptFor2b = ['Badge.tsx', 'Card.tsx'];

  it('no file outside PR 2b imports a bridge', () => {
    for (const f of walk(resolve(root, 'src'))) {
      if (PR_2B.test(f) || f.includes('design-v2')) continue;
      const text = readFileSync(f, 'utf8');
      expect(text, f).not.toMatch(/design-v2\/(Badge|Card|IconButton|ListPageHeader|TableFooterPagination|useDebouncedValue|cx|statusMeta)'/);
    }
  });

  it('bridges are deleted, except the two BillingPage (PR 2b) still uses', () => {
    for (const file of removed) {
      expect(existsSync(resolve(root, 'src/design-v2', file)), file).toBe(keptFor2b.includes(file));
    }
    expect(existsSync(resolve(root, 'src/design-v2/PillTabs.tsx'))).toBe(true);
    expect(existsSync(resolve(root, 'src/design-v2/StorePillTabs.tsx'))).toBe(true);
  });
});

describe('T6 — no hard-coded colours in the client CSS', () => {
  it('no hex or rgb() literals in index.css', () => {
    expect(css()).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/);
  });
});

describe('T7 — the sidebar shows the EMDAD logo', () => {
  it('brand is the logo image with alt text, not a generic icon', () => {
    const layout = read('src/components/PortalLayout.tsx');
    const brand = layout.slice(layout.indexOf('const brandLogo'), layout.indexOf('const profileButton'));
    expect(brand).toMatch(/<img[^>]*src="\/emdad-logo\.png"/);
    expect(brand).toMatch(/alt="EMDAD"/);
    expect(brand).not.toMatch(/fa-warehouse/);
    // One brand element, used by the desktop and the phone sidebar.
    expect(layout.match(/logo=\{brandLogo\}/g)?.length).toBe(2);
  });
});

describe('T8 — layout classes follow the reading direction (RTL)', () => {
  const physical =
    /(?<![\w-])(?:-?(?:pl|pr|ml|mr)-[\w[./]|-?(?:left|right)-[\w[./]|text-(?:left|right)\b|border-[lr](?:-|\b)|rounded-(?:[lr]|tl|tr|bl|br)(?:-|\b))/;

  it('no left/right-only class without an rtl: counterpart (pages outside PR 2b)', () => {
    const hits: string[] = [];
    for (const f of walk(resolve(root, 'src'))) {
      if (PR_2B.test(f)) continue;
      readFileSync(f, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (line.includes('rtl:') || line.includes('translate-x')) return;
          if (!/className|class=|cn\(|cx\(|'/.test(line)) return;
          if (physical.test(line)) hits.push(`${f.replace(root, '')}:${i + 1}`);
        });
    }
    expect(hits).toEqual([]);
  });
});

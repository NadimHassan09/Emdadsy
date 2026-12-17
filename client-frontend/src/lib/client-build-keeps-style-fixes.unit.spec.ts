/**
 * 2026-12-17 (found on staging before the production publish): the client portal's production builds
 * never contained shared/ds5/ds5-fixes.css. The design-system package marks only globals.css as a side
 * effect, so the bundler dropped the fixes import from the @ds entry; the dev server keeps it, so the
 * portal looked right locally only. The fixes are now imported from the @ds5 entry too, and CI checks
 * each built portal's CSS (shared/ds5/check-built-css.mjs). Written before the fix.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// @ts-expect-error plain .mjs helper without types
import { FIX_MARKERS, missingFixes } from '../../../shared/ds5/check-built-css.mjs';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

describe('the client build keeps the shared style fixes', () => {
  it('the @ds5 entry imports the fixes, after the generated stylesheet', () => {
    const src = read('../../../shared/ds5/index.ts');
    const base = src.indexOf("import './ds5.css';");
    const fixes = src.indexOf("import './ds5-fixes.css';");
    expect(base).toBeGreaterThanOrEqual(0);
    expect(fixes).toBeGreaterThan(base);
  });

  it('every marker the build check looks for is a real rule in ds5-fixes.css', () => {
    const fixesCss = read('../../../shared/ds5/ds5-fixes.css');
    expect(missingFixes(fixesCss)).toEqual([]);
    expect(FIX_MARKERS.length).toBeGreaterThanOrEqual(3);
  });

  it('the check reports a build without the fixes, whatever the minifier does with quotes', () => {
    expect(missingFixes('.ed-statcard{color:red}')).toEqual(FIX_MARKERS);
    expect(missingFixes('.ed-statcards[data-layout="tiles"]{}.ed-filter-quick{}.ed-chip-text{}')).toEqual([]);
    expect(missingFixes('.ed-statcards[data-layout=tiles]{}.ed-filter-quick{}.ed-chip-text{}')).toEqual([]);
  });

  it('CI runs the check on both built portals', () => {
    const ci = read('../../../.github/workflows/ci.yml');
    expect(ci.match(/node \.\.\/shared\/ds5\/check-built-css\.mjs dist/g) ?? []).toHaveLength(2);
  });
});

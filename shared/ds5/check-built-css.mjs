/**
 * Fails when a portal's production build is missing the hand-written fixes in shared/ds5/ds5-fixes.css.
 * (No "#!" first line: on a Windows checkout it ends in CRLF and the test runner cannot parse it.
 * Always run as `node shared/ds5/check-built-css.mjs <dist>`.)
 *
 * 2026-12-17: the client portal's builds never had them. shared/design-system-next/package.json lists
 * only "./globals.css" under "sideEffects", so the bundler dropped `import '../../ds5/ds5-fixes.css'`
 * from the @ds entry. The dev server ignores that setting, so the fixes showed locally and were missing
 * on staging and production. Run after `npm run build`: node ../shared/ds5/check-built-css.mjs dist
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Rules that exist only in ds5-fixes.css (not in the generated ds5.css). */
export const FIX_MARKERS = [
  '.ed-statcards[data-layout=tiles]', // F-STATCARD-B, the status tiles
  '.ed-filter-quick', // phone filter bar
  '.ed-chip-text', // filter chips
];

/** Minifiers differ on quoting attribute values; compare without quotes or spaces. */
const normalise = (css) => css.replace(/["'\s]/g, '');

export function missingFixes(css) {
  const flat = normalise(css);
  return FIX_MARKERS.filter((m) => !flat.includes(normalise(m)));
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('check-built-css.mjs')) {
  const dist = process.argv[2] ?? 'dist';
  const dir = join(dist, 'assets');
  const css = readdirSync(dir).filter((f) => f.endsWith('.css')).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
  const missing = missingFixes(css);
  if (missing.length) {
    console.error(`The built CSS in ${dir} is missing shared/ds5/ds5-fixes.css rules: ${missing.join(', ')}`);
    process.exit(1);
  }
  console.log(`ds5-fixes.css is in the build (${FIX_MARKERS.length} markers found in ${dir}).`);
}

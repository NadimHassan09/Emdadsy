/**
 * Fails when the built client portal's JavaScript has a carrier's name or code, or staff text about carriers.
 * (No "#!" first line: see shared/ds5/check-built-css.mjs.)
 *
 * Owner rule: a client never learns that EMDAD uses outside carriers. 2026-12-27: no page showed it, but the files
 * every visitor downloads had `babel_en_route` and the Arabic staff messages about "الناقل", because the shared
 * dictionaries of both portals were imported whole. Run after `npm run build`:
 *   node scripts/check-no-carrier-text.mjs dist
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The names of backend/src/modules/client-portal/oms/client-carrier-scrub.ts and the codes of
 * backend/src/modules/shipping/shipping.constants.ts (no-carrier-text-in-build.unit.spec.ts compares them).
 */
const RULES = [
  // Distinctive Latin names: also inside a longer word (`babelNeighbourhoodId`, `BABEL_EXPRESS`).
  ['carrier name', /babel|joud|fatih|deliveroo|olivery|tarabut|logestechs/gi],
  // Names that are also part of ordinary words: whole words only. `_` counts as an edge (`SILA_SY`).
  ['carrier name', /(?<![\p{L}\p{N}])(?:sila|sena|masarat|سينا|بابل|بابيل|صلة|ديليفرو|جود|الفاتح|ترابط|مسارات)(?![\p{L}\p{N}])/giu],
  // Sentences and labels. A bare lower-case `carrier` is an API field or event name, not text.
  ['text about carriers', /(?<=\p{L} )carriers?\b|\bcarriers?(?= \p{L})|\bcarrier_[a-z]|shipping compan(?:y|ies)/giu],
  ['text about carriers', /\bCarriers?\b|MOCK_CARRIER/g],
  ['text about carriers', /ناقل|شرك(?:ة|ات) الشحن/g],
];

/** The same letters with another meaning. */
const HARMLESS = [
  '@babel/', // the JavaScript compiler, in library code
  'بابليت', // a village in the Syrian address list
  'الوضع الفاتح', // "light mode"
];

/** Every hit in one file's text: the rule, the word and what is around it. */
export function carrierText(js) {
  // A bundler may write Arabic as \uXXXX.
  let text = js.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  for (const words of HARMLESS) text = text.replaceAll(words, ' ');
  return RULES.flatMap(([rule, pattern]) =>
    [...text.matchAll(pattern)].map((m) => ({
      rule,
      word: m[0],
      around: text.slice(Math.max(0, m.index - 30), m.index + m[0].length + 30).replace(/\s+/g, ' '),
    })),
  );
}

if (process.argv[1]?.endsWith('check-no-carrier-text.mjs')) {
  const dir = join(process.argv[2] ?? 'dist', 'assets');
  const files = readdirSync(dir).filter((f) => f.endsWith('.js'));
  if (files.length === 0) {
    console.error(`No JavaScript in ${dir}: build the client portal first.`);
    process.exit(1);
  }
  const hits = files.flatMap((file) => carrierText(readFileSync(join(dir, file), 'utf8')).map((hit) => ({ file, ...hit })));
  if (hits.length) {
    console.error(`The client portal's JavaScript tells clients about carriers (${hits.length} places):`);
    for (const h of hits) console.error(`  ${h.file}: ${h.rule} "${h.word}" in: ${h.around}`);
    console.error('Move the staff text to a module that only the admin portal imports.');
    process.exit(1);
  }
  console.log(`No carrier name and no text about carriers in ${files.length} JavaScript files of ${dir}.`);
}

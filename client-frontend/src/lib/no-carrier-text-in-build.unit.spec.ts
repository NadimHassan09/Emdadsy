/**
 * Owner rule: a client never learns of the outside carriers, not even by reading the portal's JavaScript. CI scans the
 * built files with scripts/check-no-carrier-text.mjs; these tests keep that scan honest.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// @ts-expect-error plain .mjs helper without types
import { carrierText } from '../../scripts/check-no-carrier-text.mjs';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const quoted = (src: string) => [...src.matchAll(/'([^']+)'/g)].map((m) => m[1]);

describe('the check of the built client JavaScript', () => {
  it('finds every carrier code of the backend', () => {
    const src = read('../../../backend/src/modules/shipping/shipping.constants.ts');
    const codes = [...src.matchAll(/export const (\w+)_CODE = '(\w+)'/g)].filter((m) => m[1] !== 'MANUAL_SHIPPING').map((m) => m[2]);
    expect(codes.length).toBeGreaterThanOrEqual(6);
    for (const code of codes) expect(carrierText(`x=\`${code}\``), code).not.toEqual([]);
  });

  it('finds every carrier name the API removes from client text', () => {
    const src = read('../../../backend/src/modules/client-portal/oms/client-carrier-scrub.ts');
    const names = quoted(src.slice(src.indexOf('// English names.'), src.indexOf('\n];')));
    expect(names.length).toBeGreaterThanOrEqual(30);
    for (const name of names) expect(carrierText(`x=\`${name}\``), name).not.toEqual([]);
  });

  it.each([
    ['a step key', 'babel_en_route:{tone:`blue`}'],
    ['a key built at run time', 'G[`babel_${e}`]'],
    ['a field name', 'e.babelNeighbourhoodId'],
    ['an English sentence', '[/The carrier has the parcel\\./]'],
    ['a sentence that ends with it', '`We deleted the shipment at the carrier.`'],
    ['an English label', 'label:`Carrier`'],
    ['a staff message type', 'carrier_event_flagged:{}'],
    ['an Arabic sentence', '`لم يستلم الناقل الطرد بعد.`'],
    ['Arabic written as escapes', '"\\u0627\\u0644\\u0646\\u0627\\u0642\\u0644"'],
    ['"shipping company"', '`اتصل بشركة الشحن`'],
  ])('finds %s', (_, js) => {
    expect(carrierText(js)).not.toEqual([]);
  });

  it.each([
    ['the compiler helpers', '"@babel/helpers - typeof"'],
    ['light mode', '`الوضع الفاتح`'],
    ['a Syrian village', '"بابليت","باسوطة"'],
    ['ordinary Arabic words', '`المنتج موجود في المستودع`'],
    ['our own courier', '`خرجت للتسليم مع المندوب`:`Out for delivery with the courier`'],
    ['the phone library', 'n.carrierCode,p.carrierCode'],
    ['an API field or event name', '{carrier:M.trim()||void 0,source:`carrier`,x:e.startsWith(`carrier.`)}'],
  ])('accepts %s', (_, js) => {
    expect(carrierText(js)).toEqual([]);
  });

  it('CI runs the check on the built client portal', () => {
    expect(read('../../../.github/workflows/ci.yml')).toMatch(
      /working-directory: client-frontend[\s\S]*npm run build[\s\S]*node scripts\/check-no-carrier-text\.mjs dist/,
    );
  });
});

/**
 * Owner rule (client report 2026-12-07): the client portal never says that orders go through an
 * external carrier or shipping company. Shipments are "out for delivery" / "with the courier".
 * This scans every client source file for user-visible text (string literals that are sentences, or
 * any text passed to t()) naming a carrier, a shipping company or a carrier brand.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const WORDS = /(carrier|shipping compan|courier compan|babel|fatih|شركة الشحن|شركات الشحن|شركة شحن|الناقل)/i;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

function visibleCarrierTexts(): string[] {
  const root = resolve(process.cwd(), 'src');
  const hits: string[] = [];
  for (const file of walk(root).filter((p) => /\.(tsx|ts)$/.test(p) && !/\.(spec|test)\./.test(p))) {
    const code = readFileSync(file, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/.*$/gm, '$1');
    for (const m of code.matchAll(/(t\(\s*)?(?:'([^'\n]*)'|"([^"\n]*)"|`([^`]*)`)/g)) {
      const text = m[2] ?? m[3] ?? m[4] ?? '';
      const isSentence = /\s/.test(text.trim());
      const isTranslated = !!m[1];
      if (WORDS.test(text) && (isSentence || isTranslated)) {
        hits.push(`${file.slice(root.length + 1)}: ${text.slice(0, 100)}`);
      }
    }
  }
  return hits;
}

describe('client portal wording: no external carrier or shipping company', () => {
  it('no page or component shows carrier / shipping-company text', () => {
    expect(visibleCarrierTexts()).toEqual([]);
  });

  it('the scan itself finds such text (self-check)', () => {
    expect(WORDS.test('ما زال لدى شركات الشحن')).toBe(true);
    expect(WORDS.test('Still with carriers')).toBe(true);
    expect(WORDS.test('محصّلة مع المندوب')).toBe(false);
  });
});

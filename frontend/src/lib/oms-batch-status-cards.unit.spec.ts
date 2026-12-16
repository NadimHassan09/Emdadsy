/**
 * Owner 2026-12-17 (status cards, direction B): the two OMS batch pages were the last admin pages on
 * the old StatusCardNav (a tint, no icon). They now use the shared StatusCards with the tone and icon the
 * OMS orders list gives the same status. Values, labels and counts are unchanged. Written before the change.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(process.cwd(), 'src');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

const PAGES: Record<string, Record<string, [string, string]>> = {
  'pages/OmsBatchesPage.tsx': {
    "''": ['neutral', 'grid'],
    "'active'": ['blue', 'package-open'],
    "'issues'": ['danger', 'alert'],
    "'completed'": ['success', 'check-check'],
  },
  'pages/OmsBatchDetailPage.tsx': {
    "''": ['neutral', 'grid'],
    "'pending'": ['warning', 'hourglass'],
    "'processing'": ['blue', 'package-open'],
    "'ready'": ['teal', 'package-check'],
    "'shipped'": ['success', 'truck'],
    "'issues'": ['danger', 'alert'],
  },
};

describe('OMS batch pages use the shared status cards (direction B)', () => {
  for (const [page, statuses] of Object.entries(PAGES)) {
    const src = read(page);

    it(`${page}: the shared StatusCards, not the old StatusCardNav`, () => {
      expect(src).not.toContain('StatusCardNav');
      expect(src).not.toContain('STATUS_CARD_TONES');
      expect(src).toMatch(/import \{[^}]*\bStatusCards\b[^}]*\} from '@ds5'/);
      expect(src).toMatch(/<StatusCards\s/);
    });

    for (const [value, [tone, icon]] of Object.entries(statuses)) {
      it(`${page}: ${value} gets tone ${tone} and icon ${icon}`, () => {
        expect(src).toMatch(new RegExp(`value: ${value},[^\\n]*tone: '${tone}', icon: '${icon}'`));
      });
    }
  }

  it('no admin page imports the old StatusCardNav any more', () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(name) && !/\.spec\.tsx?$/.test(name) && /\bStatusCardNav\b/.test(readFileSync(p, 'utf8'))) offenders.push(p);
      }
    };
    walk(join(root, 'pages'));
    walk(join(root, 'components'));
    expect(offenders).toEqual([]);
  });
});

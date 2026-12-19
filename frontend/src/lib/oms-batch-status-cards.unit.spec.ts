/**
 * Owner 2026-12-17 (status cards, direction B): the two OMS batch pages were the last admin pages on
 * the old StatusCardNav (a tint, no icon). They now use the shared StatusCards with the tone and icon the
 * OMS orders list gives the same status. Values, labels and counts are unchanged. Written before the change.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(process.cwd(), 'src');

// Owner 2026-12-19: the batch pages are gone; the orders list is the only place to work on a batch.
describe('the old StatusCardNav is gone (direction B)', () => {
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

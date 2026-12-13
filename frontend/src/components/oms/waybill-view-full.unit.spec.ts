import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Owner 2026-12-13: the waybill screen showed only the first 4 products and cut the address at
 * 3 lines, while the printed label (server PDF) shows everything. The screen shows it all too.
 */
const src = readFileSync(join(__dirname, 'OmsWaybillView.tsx'), 'utf8');

describe('waybill screen view shows the whole label', () => {
  it('every product row is shown (no first-4 limit)', () => {
    expect(src).not.toMatch(/items\.slice\(0,\s*4\)/);
    expect(src).toMatch(/waybill\.items\.map\(/);
  });
  it('the address and notes are never cut to a few lines; long words wrap', () => {
    expect(src).not.toMatch(/WebkitLineClamp/);
    expect(src).toMatch(/overflowWrap: 'anywhere'/);
  });
});

/** Milestone 14 (FIN-0191, D-014): the client portal offers no order delete; the client cancels. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '..');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return files(p);
    return /\.(ts|tsx)$/.test(name) && !/\.spec\./.test(name) ? [p] : [];
  });
}

describe('M14 client portal has no order delete', () => {
  it('FIN-0191 no client code sends a DELETE for an OMS order', () => {
    const offenders = files(SRC).filter((f) => /\.delete\(\s*`\/oms\/orders/.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('FIN-0191 the order sheet offers Cancel order for a saved order, never Delete', () => {
    const src = readFileSync(join(SRC, 'components/sheets/OmsSheet.tsx'), 'utf8');
    expect(src).not.toMatch(/deleteClientOmsOrder/);
    expect(src).not.toMatch(/t\('Delete', 'حذف'\)/);
    expect(src).toMatch(/cancelClientOmsOrder\(row\.id\)/);
    expect(src).toMatch(/Are you sure you want to cancel this order\?/);
  });
});

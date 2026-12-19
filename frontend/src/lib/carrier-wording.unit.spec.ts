/**
 * Client 2026-12-19/20: the client's customers must never read that a third party ships their orders.
 * The admin app (and the backend texts it shows or prints) says "الناقل" / "Carrier", never
 * "شركة الشحن" / "شركات الشحن" / "Shipping company".
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOTS = [
  resolve(__dirname, '..'), // frontend/src
  resolve(__dirname, '../../../backend/src'),
  resolve(__dirname, '../../../shared'),
];
const BANNED_AR = /شركة الشحن|شركات الشحن|شركة شحن|شركات شحن/;
const BANNED_EN = /shipping compan(y|ies)/i;

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.(spec|test)\.|integration/.test(name)) out.push(p);
  }
  return out;
}

describe('Client 2026-12-20: carrier wording is "الناقل" / "Carrier" everywhere', () => {
  it('no source file shows "شركة الشحن" or "Shipping company" any more', () => {
    const hits: string[] = [];
    for (const root of ROOTS) {
      for (const f of files(root)) {
        const lines = readFileSync(f, 'utf8').split(/\r?\n/);
        lines.forEach((line, i) => {
          if (BANNED_AR.test(line) || BANNED_EN.test(line)) hits.push(`${f.split(/[\\/]src[\\/]|[\\/]shared[\\/]/).pop()}:${i + 1}`);
        });
      }
    }
    expect(hits).toEqual([]);
  });
});

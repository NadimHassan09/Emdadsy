/**
 * Owner rule: for a client, EMDAD is the carrier. The portal offers no tracking number column and never says that a
 * tracking or waybill number exists. Pair of client-no-carrier.integration.ts in the backend.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { CLIENT_OMS_EXPORT_COLUMNS, CLIENT_OUTBOUND_EXPORT_COLUMNS } from '../services/clientOrdersExport';

const NUMBER_WORDS = /\bAWB\b|\b[Ww]aybill|\b[Tt]racking (number|#|no\b)|رقم التتبع|بوليصة|أو التتبع/;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

describe('client portal: no carrier number', () => {
  it('the export columns have no tracking number', () => {
    for (const columns of [CLIENT_OMS_EXPORT_COLUMNS, CLIENT_OUTBOUND_EXPORT_COLUMNS]) {
      expect(columns.map((c) => c.id)).not.toContain('tracking_number');
    }
  });

  it('nothing the server sends is recognised by the word carrier (D-185)', () => {
    const root = resolve(process.cwd(), 'src');
    const hits = files(root)
      .filter((p) => /\.tsx?$/.test(p) && !/\.(spec|test)\./.test(p))
      .filter((p) => /['"`]carrier\b/i.test(readFileSync(p, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')));
    expect(hits.map((p) => p.slice(root.length + 1))).toEqual([]);
  });

  it('no page or component mentions a tracking or waybill number', () => {
    const root = resolve(process.cwd(), 'src');
    const hits = files(root)
      .filter((p) => /\.tsx?$/.test(p) && !/\.(spec|test)\./.test(p))
      .flatMap((p) =>
        readFileSync(p, 'utf8')
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .split('\n')
          .filter((line) => NUMBER_WORDS.test(line.replace(/(^|[^:])\/\/.*$/, '$1')))
          .map((line) => `${p.slice(root.length + 1)}: ${line.trim()}`),
      );
    expect(hits).toEqual([]);
  });
});

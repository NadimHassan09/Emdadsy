/**
 * D-168 row 8: what each carrier is told about a DOLLAR order stays the same, byte for byte. The fixture was recorded
 * from the code before the lira gate (`RECORD=1 npx jest carrier-dollar-requests` writes it again; only do that when a
 * dollar request is meant to change).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { ADAPTERS, requestsOf } from '../../integration-tests/lira/carrier-http';
import type { ShippingCreateShipmentInput } from './shipping-provider.interface';

const FIXTURE = join(__dirname, 'carrier-dollar-requests.fixture.json');
const CASES: Record<string, Partial<ShippingCreateShipmentInput>> = {
  'COD 45.50': {},
  'COD 45.50, the recipient pays shipping': { payer: 'receiver' },
  prepaid: { codAmount: 0 },
};

describe('D-168 the requests of a dollar order', () => {
  const recorded = existsSync(FIXTURE) ? JSON.parse(readFileSync(FIXTURE, 'utf8')) : {};
  const now: Record<string, unknown> = {};
  afterAll(() => { if (process.env.RECORD) writeFileSync(FIXTURE, `${JSON.stringify(now, null, 1)}\n`); });

  for (const code of Object.keys(ADAPTERS) as Array<keyof typeof ADAPTERS>) {
    it.each(Object.keys(CASES))(`${code}: %s is sent exactly as before`, async (name) => {
      const sent = JSON.parse(JSON.stringify(await requestsOf(code, CASES[name])));
      now[`${code}: ${name}`] = sent;
      if (!process.env.RECORD) expect(sent).toEqual(recorded[`${code}: ${name}`]);
      expect(sent.length).toBeGreaterThan(0);
    });
  }
});

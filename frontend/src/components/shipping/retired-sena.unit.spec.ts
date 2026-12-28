/** D-169: Sena is retired. No list, form or setting of this app offers it; only old shipments may still name it. */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { carrierFormToSavePayload, type CarrierShippingFormValue } from './carrier-shipping-form';

const SRC = join(__dirname, '../..');
/** Where the name stays: how an old shipment reads, and how its payer is shown. */
const HISTORY = ['lib/timeline-actor.ts', 'lib/shipping-payer.ts'];
/** A sentence of the cancel window and one placeholder: member B's pages, B has the note. Drop them here once they are gone. */
const FOR_MEMBER_B = ['pages/OmsOrdersListPage.tsx', 'pages/finance/FloatReconciliationPage.tsx'];

const sources = (dir = ''): string[] =>
  readdirSync(join(SRC, dir), { withFileTypes: true }).flatMap((e) => {
    const path = dir ? `${dir}/${e.name}` : e.name;
    if (e.isDirectory()) return sources(path);
    return /\.tsx?$/.test(e.name) && !/\.spec\.tsx?$/.test(e.name) ? [path] : [];
  });

describe('D-169 Sena is offered nowhere', () => {
  it('no source names it, apart from the labels of old shipments', () => {
    const files = sources();
    expect(files.length).toBeGreaterThan(200);
    const named = files.filter((f) => /\bsena(_|\b)|سينا/i.test(readFileSync(join(SRC, f), 'utf8')));
    expect(named.filter((f) => ![...HISTORY, ...FOR_MEMBER_B].includes(f))).toEqual([]);
  });

  it('every carrier saves the collection currency that was chosen', () => {
    for (const shippingProviderCode of ['BABEL_EXPRESS', 'FATIH_CARGO', 'SILA_SY', 'DELIVERY_JOUD']) {
      const form = {
        city: 'حماة', district: '', addressLine1: 'x', addressLine2: '', packageType: 'box', packageCount: '1', cartons: [], catalog: [],
        currency: 'USD', deliveryType: 'address', shippingPayer: 'sender', shippingProviderCode, shippingServiceId: '', shippingHubId: '',
      } as unknown as CarrierShippingFormValue;
      expect(carrierFormToSavePayload({ ...form, collectionCurrency: 'SYP' }).codCollectionCurrency).toBe('SYP');
      expect(carrierFormToSavePayload(form).codCollectionCurrency).toBe('USD');
    }
  });
});

/** D-169: Sena is retired. No list, form or setting of this app offers it; only old shipments may still name it. */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { carrierFormToSavePayload, type CarrierShippingFormValue } from './carrier-shipping-form';

const SRC = join(__dirname, '../..');
/** Where the name stays: how an old shipment reads, and how its payer is shown. */
const HISTORY = ['lib/timeline-actor.ts', 'lib/shipping-payer.ts'];
/** The whole name, with or without a joined و/ف/ب/ل/ك; not the same letters inside a word such as تحسينات. */
const SENA = /\bsena(_|\b)|(?<!\p{L})[وفبلك]?سينا(?!\p{L})/iu;

const sources = (dir = ''): string[] =>
  readdirSync(join(SRC, dir), { withFileTypes: true }).flatMap((e) => {
    const path = dir ? `${dir}/${e.name}` : e.name;
    if (e.isDirectory()) return sources(path);
    return /\.tsx?$/.test(e.name) && !/\.spec\.tsx?$/.test(e.name) ? [path] : [];
  });

describe('D-169 Sena is offered nowhere', () => {
  it('knows the name from a word that only contains its letters', () => {
    for (const text of ['سينا', 'شحن مع سينا.', 'وسينا', 'لسينا', "'SENA_X'", 'Sena']) expect(SENA.test(text), text).toBe(true);
    for (const text of ['تحسينات', 'تحسينا', 'Kasena']) expect(SENA.test(text), text).toBe(false);
  });

  it('no source names it, apart from the labels of old shipments', () => {
    const files = sources();
    expect(files.length).toBeGreaterThan(200);
    const named = files.filter((f) => SENA.test(readFileSync(join(SRC, f), 'utf8')));
    expect(named.filter((f) => !HISTORY.includes(f))).toEqual([]);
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

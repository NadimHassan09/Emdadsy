/**
 * Owner 2026-12-12: Sena's merchant account currency is USD and it refuses SYP COD. The shipping form
 * locks Sena's COD currency to USD (it was locked to New SYP since 2026-12-09) and saves USD.
 */
import { describe, expect, it } from 'vitest';

import {
  carrierFormToSavePayload,
  codCurrencyLockedFor,
  currencyAfterCarrierSelect,
  providerSupportedCurrencies,
  type CarrierShippingFormValue,
} from './carrier-shipping-form';

const form = (over: Partial<CarrierShippingFormValue> = {}): CarrierShippingFormValue => ({
  city: 'حماة',
  district: '',
  addressLine1: 'x',
  addressLine2: '',
  packageType: 'box',
  packageCount: '1',
  cartons: [],
  catalog: [],
  currency: 'USD',
  deliveryType: 'address',
  shippingPayer: 'sender',
  shippingProviderCode: 'SENA_EXPRESS',
  shippingServiceId: 'SENA_EXPRESS:598',
  shippingHubId: '',
  ...over,
});

describe('Sena COD currency is USD (owner 2026-12-12)', () => {
  it('Sena supports USD only and is locked to it', () => {
    expect(providerSupportedCurrencies('SENA_EXPRESS')).toEqual(['USD']);
    expect(codCurrencyLockedFor('SENA_EXPRESS')).toBe('USD');
    expect(codCurrencyLockedFor(' sena_express ')).toBe('USD');
    expect(currencyAfterCarrierSelect('SENA_EXPRESS')).toBe('USD');
  });

  it('other carriers keep the free USD / SYP choice', () => {
    for (const code of ['BABEL_EXPRESS', 'FATIH_CARGO', 'SILA_SY', '']) {
      expect(codCurrencyLockedFor(code)).toBeNull();
      expect(providerSupportedCurrencies(code)).toEqual(['USD', 'SYP']);
    }
  });

  it('saving a Sena form sends USD even if SYP was picked before switching to Sena', () => {
    expect(carrierFormToSavePayload(form({ collectionCurrency: 'SYP' })).codCollectionCurrency).toBe('USD');
    expect(carrierFormToSavePayload(form()).codCollectionCurrency).toBe('USD');
  });

  it('other carriers still save the chosen collection currency', () => {
    const p = carrierFormToSavePayload(form({ shippingProviderCode: 'BABEL_EXPRESS', collectionCurrency: 'SYP' }));
    expect(p.codCollectionCurrency).toBe('SYP');
  });
});

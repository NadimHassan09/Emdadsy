import { missingReasonText } from './missing-reasons';

describe('Milestone 5: why a value is missing, in plain words (FIN-0031)', () => {
  it('FIN-0031 every shipping fee skip reason has a plain sentence, never a code', () => {
    const reasons = ['no_configuration', 'weight_settings_incomplete', 'no_rate', 'missing_weight', 'currency_mismatch'];
    for (const r of reasons) {
      const text = missingReasonText('shipping_fee', r);
      expect(text).toBeTruthy();
      expect(text).not.toContain('_');
    }
    expect(missingReasonText('shipping_fee', 'weight_settings_incomplete')).toBe(
      'the global weight policy is not configured',
    );
    expect(missingReasonText('shipping_fee', 'no_rate')).toBe('no rate group covers the destination');
  });

  it('FIN-0031 the same code means different things for the fee and the carrier cost', () => {
    expect(missingReasonText('carrier_cost', 'no_rate')).toBe('the SYP cost has no exchange rate yet');
    expect(missingReasonText('carrier_cost', 'no_cost')).toBe('the carrier has not sent a cost');
  });

  it('FIN-0031 an unknown or empty reason gives no text', () => {
    expect(missingReasonText('shipping_fee', null)).toBeNull();
    expect(missingReasonText('shipping_fee', 'something_new')).toBeNull();
  });
});

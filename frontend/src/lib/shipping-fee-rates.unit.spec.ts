import { describe, expect, it } from 'vitest';

import {
  additionalChargeText,
  carrierCostLine,
  groupRequestBody,
  hasFeeReason,
  marginText,
  missingWeightSettings,
  settingsFormFromServer,
  weightPolicyLabel,
} from './shipping-fee-rates';
import { missingValueReason } from './missing-values';

const EMPTY = { currency: 'USD', baseWeightKg: null, incrementKg: null, incrementCharge: null };

describe('Milestone 5: Shipping Fee Rates page (FIN-0022, FIN-0023)', () => {
  it('FIN-0022 unsaved weight settings are shown as not configured, never as 10 kg / 5 kg', () => {
    const form = settingsFormFromServer(EMPTY);
    expect(form).toMatchObject({ baseWeightKg: '', incrementKg: '', incrementCharge: '', configured: false });
    expect(settingsFormFromServer(undefined)).toMatchObject({ baseWeightKg: '', configured: false });
    expect(weightPolicyLabel(EMPTY, 'en')).toBe('Not configured');
    expect(weightPolicyLabel(EMPTY, 'ar')).toBe('غير مُعدّ');

    const saved = { currency: 'USD', baseWeightKg: '3', incrementKg: '1', incrementCharge: '0.5' };
    expect(settingsFormFromServer(saved)).toMatchObject({ baseWeightKg: '3', incrementKg: '1', incrementCharge: '0.5', configured: true });
    expect(weightPolicyLabel(saved, 'en')).toBe('Up to 3 kg, +$0.5 per started 1 kg');
  });

  it('FIN-0022 the calculator explains which settings are missing', () => {
    expect(missingWeightSettings(EMPTY, 'en')).toEqual([
      'Base weight included (kg)',
      'Additional weight increment (kg)',
      'Charge per increment (USD)',
    ]);
    expect(missingWeightSettings({ ...EMPTY, baseWeightKg: '3' }, 'en')).toHaveLength(2);
    expect(missingWeightSettings({ currency: 'USD', baseWeightKg: '3', incrementKg: '1', incrementCharge: '0' }, 'en')).toEqual([]);
  });

  it('FIN-0023 a custom group sends its own thresholds; the global policy sends none', () => {
    const base = { nameAr: 'مجموعة', nameEn: '', areaCategory: 'rural' as const, baseRate: '4', active: true, locations: [] };
    const custom = groupRequestBody({ ...base, policyMode: 'custom', customIncWeight: '2', customStepWeight: '1', customStepCharge: '0.5' });
    expect(custom).toMatchObject({ baseRate: 4, baseWeightKg: 2, incrementKg: 1, incrementCharge: 0.5 });

    const global = groupRequestBody({ ...base, policyMode: 'default', customIncWeight: '2', customStepWeight: '1', customStepCharge: '0.5' });
    expect(global).toMatchObject({ baseWeightKg: null, incrementKg: null, incrementCharge: null });
  });

  it('FIN-0039 a shipping fee or carrier cost change needs a reason of 3 characters or more', () => {
    expect(hasFeeReason('')).toBe(false);
    expect(hasFeeReason('  ab ')).toBe(false);
    expect(hasFeeReason('Agreed with client')).toBe(true);
  });

  it('FIN-0213 an SYP carrier cost shows its SYP amount, rate and USD; a missing one says why', () => {
    const syp = {
      usd: '2.50',
      source: 'carrier' as const,
      originalAmount: '300.00',
      originalCurrency: 'SYP',
      fxRate: '120',
      fxRateDate: '2026-12-03',
      missing: null,
    };
    // Owner rule 2026-12-12: the fee leads with the carrier's own currency; USD only when a rate is known.
    expect(carrierCostLine(syp, 'en')).toBe('300.00 SYP · carrier ($2.50 at 120 per USD, 2026-12-03)');
    expect(carrierCostLine({ ...syp, usd: null, fxRate: null, fxRateDate: null, missing: 'no_rate' }, 'en')).toBe(
      '300.00 SYP · carrier',
    );
    expect(carrierCostLine(null, 'en')).toBe('Missing');
    // Owner 2026-12-12: a carrier fee with no stated currency is never shown as USD.
    expect(carrierCostLine({ ...syp, usd: null, originalCurrency: null, fxRate: null, fxRateDate: null, missing: 'no_currency' }, 'en')).toBe(
      '300.00 · currency unknown',
    );
  });

  it('FIN-0031 Needs attention says why the fee or carrier cost is missing, in plain words', () => {
    expect(missingValueReason({ field: 'shipping_fee', reason: 'weight_settings_incomplete' }, false)).toBe(
      'The global weight policy is not configured',
    );
    expect(missingValueReason({ field: 'carrier_cost', reason: 'no_rate' }, false)).toBe(
      'The SYP cost has no exchange rate yet',
    );
    expect(missingValueReason({ field: 'shipping_fee', reason: 'no_rate' }, true)).toBe('لا توجد مجموعة أسعار تغطي الوجهة');
    expect(missingValueReason({ field: 'shipping_fee', reason: null }, false)).toBe('—');
  });

  it('FIN-0023 an incomplete custom policy example says not configured, never "+$ per kg"', () => {
    expect(additionalChargeText('', '', 'en')).toBe('Not configured');
    expect(additionalChargeText('1', '', 'en')).toBe('Not configured');
    expect(additionalChargeText(null, '1', 'ar')).toBe('غير مُعدّ');
    expect(additionalChargeText('1', '0.5', 'en')).toBe('+$1 per 0.5 kg started');
  });

  it('FIN-0038 a negative margin is written -$2.00 and marked as a loss', () => {
    expect(marginText({ margin: '-2.00', loss: true }, 'en')).toBe('-$2.00 · loss');
    expect(marginText({ margin: '5.00', loss: false }, 'en')).toBe('$5.00');
    expect(marginText({ margin: '-2.00', loss: true }, 'ar')).toBe('-$2.00 · خسارة');
  });
});

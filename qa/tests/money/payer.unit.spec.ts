import { test, expect } from '@playwright/test';
import {
  DEFAULT_SHIPPING_PAYMENT_MODE, SHIPPING_PAYMENT_MODE_OPTIONS, mapPayerForCarrier,
  resolvePaymentModeFromPayer, normalizeCarrierCode, type ShippingPaymentMode,
} from '../../../frontend/src/lib/shipping-payer';
import { note } from '../../lib/tags';

/** A-22b (owner 15 Nov): every carrier offers both payer options; default = sender (EMDAD pays). Babel's "reseller" = sender. */
const CARRIERS: Record<string, string> = {
  BABEL: 'reseller', SILA: 'sender', SENA: 'sender', DELIVERY_JOUD: 'sender', FATIH_CARGO: 'sender', MOCK: 'reseller', MANUAL: 'sender', '': 'sender',
};

test.describe('UT payer mapping (money)', () => {
  test('[UT-PAY-001] default payment mode is EMDAD_PAYS (sender) @blocking @P0', () => {
    note('S: owner 15 Nov A-22b', 'EMDAD_PAYS');
    expect(DEFAULT_SHIPPING_PAYMENT_MODE).toBe('EMDAD_PAYS');
  });

  test('[UT-PAY-002] both options are offered in the UI model @blocking @P0', () => {
    note('S: owner 15 Nov A-22b', 'EMDAD_PAYS and RECIPIENT_PAYS both present');
    expect(SHIPPING_PAYMENT_MODE_OPTIONS.map((o) => o.value).sort()).toEqual(['EMDAD_PAYS', 'RECIPIENT_PAYS']);
  });

  for (const [carrier, payer] of Object.entries(CARRIERS)) {
    test(`[UT-PAY-010-${carrier || 'UNASSIGNED'}] EMDAD_PAYS → "${payer}" @blocking @P0`, () => {
      note('S+C: owner 15 Nov; shipping-payer.ts', `sender-equivalent "${payer}"`);
      expect(mapPayerForCarrier('EMDAD_PAYS', carrier)).toBe(payer);
    });
    test(`[UT-PAY-020-${carrier || 'UNASSIGNED'}] RECIPIENT_PAYS → "receiver" (option kept for the future) @blocking @P1`, () => {
      note('S: owner 15 Nov A-22b', 'receiver for every carrier');
      expect(mapPayerForCarrier('RECIPIENT_PAYS', carrier)).toBe('receiver');
    });
    for (const mode of ['EMDAD_PAYS', 'RECIPIENT_PAYS'] as ShippingPaymentMode[]) {
      test(`[UT-PAY-030-${carrier || 'UNASSIGNED'}-${mode}] mode→payer→mode round-trips @blocking @P0`, () => {
        note('C: resolve/map symmetry', 'same mode comes back (reseller & sender both read as EMDAD_PAYS)');
        expect(resolvePaymentModeFromPayer(mapPayerForCarrier(mode, carrier))).toBe(mode);
      });
    }
  }

  test('[UT-PAY-040] missing stored payer is read as EMDAD_PAYS @blocking @P1', () => {
    note('C: shipping-payer.ts', 'null/undefined → EMDAD_PAYS');
    expect(resolvePaymentModeFromPayer(null)).toBe('EMDAD_PAYS');
    expect(resolvePaymentModeFromPayer(undefined)).toBe('EMDAD_PAYS');
  });

  test('[UT-PAY-041] unknown carrier throws instead of sending a wrong payer @blocking @P1', () => {
    note('C: shipping-payer.ts doc', 'Error');
    expect(() => mapPayerForCarrier('EMDAD_PAYS', 'NO_SUCH_CARRIER')).toThrow();
  });

  test('[UT-PAY-050] carrier aliases normalise (Arabic/short/mixed case) @nonblocking @P2', () => {
    note('C: shipping-payer.ts', 'known aliases map to canonical codes');
    expect(normalizeCarrierCode('babel')).toBe('BABEL_EXPRESS');
    expect(normalizeCarrierCode('Sila-SY')).toBe('SILA_SY');
    expect(normalizeCarrierCode('الفاتح')).toBe('FATIH_CARGO');
  });
});

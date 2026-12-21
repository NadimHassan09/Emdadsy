import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { latestMovementText } from './client-order-columns';

/** D-154: the client reads the step and the reason in our own words; the section never shows an API message. */
describe('D-154 latest movement in the client Orders table', () => {
  const m = {
    source: 'carrier' as const,
    text: 'محاولة تسليم غير ناجحة',
    textEn: 'Unsuccessful delivery attempt',
    reasonAr: 'رفض العميل الاستلام',
    reasonEn: 'The customer refused the delivery',
    code: 'delivery_failed',
    at: null,
  };

  it('step and reason, in the portal language', () => {
    expect(latestMovementText(m, true)).toBe('محاولة تسليم غير ناجحة: رفض العميل الاستلام');
    expect(latestMovementText(m, false)).toBe('Unsuccessful delivery attempt: The customer refused the delivery');
  });

  it('no reason: the step alone', () => {
    expect(latestMovementText({ ...m, reasonAr: null, reasonEn: null }, true)).toBe('محاولة تسليم غير ناجحة');
  });

  it('the movement section shows the reason and never prints the API message or error', () => {
    const panel = readFileSync(resolve(__dirname, '../components/ClientShipmentMovementPanel.tsx'), 'utf8');
    expect(panel).toContain('client-movement-reason');
    expect(panel).not.toMatch(/data\?\.message|errorMessage|infoMessage/);
  });
});

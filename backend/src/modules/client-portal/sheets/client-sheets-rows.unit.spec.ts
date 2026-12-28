import { SHEET_HEADERS, sheetRow } from './client-sheets-google.service';

/** D-166: the shop's Google sheet mixed dollar and lira orders under one "Subtotal (USD)" heading. */
const order = (over: object) => ({
  orderNumber: 'OMS-1', status: 'draft', recipientName: 'Test', recipientPhone: '0944123456', city: 'دمشق',
  requiredShipDate: new Date('2026-12-30'), paymentMethod: 'COD', subtotal: '3000', currency: 'SYP_NEW',
  externalReference: null, clientReference: null, createdAt: new Date('2026-12-28'), lines: [{ id: 'l' }], ...over,
}) as never;
const cell = (row: string[], heading: string) => row[SHEET_HEADERS.indexOf(heading)];

describe('the Google sheet of a shop', () => {
  it('each row says its own currency, and no heading claims dollars', () => {
    expect(SHEET_HEADERS.join()).not.toMatch(/USD/);
    const lira = sheetRow(order({}));
    const dollar = sheetRow(order({ subtotal: '45.5', currency: 'USD' }));
    expect([cell(lira, 'Subtotal'), cell(lira, 'Currency')]).toEqual(['3000', 'SYP']);
    expect([cell(dollar, 'Subtotal'), cell(dollar, 'Currency')]).toEqual(['45.5', 'USD']);
    expect(lira).toHaveLength(SHEET_HEADERS.length);
  });

  it('a prepaid order without prices has no amount, and the columns from before keep their places', () => {
    const row = sheetRow(order({ paymentMethod: 'PREPAID', subtotal: '0' }));
    expect(cell(row, 'Subtotal')).toBe('');
    expect(SHEET_HEADERS.slice(0, 11)).toEqual([
      'Order #', 'Status', 'Recipient', 'Phone', 'City', 'Required Ship Date', 'Payment', 'Subtotal', 'Lines', 'External Ref', 'Created At',
    ]);
  });
});

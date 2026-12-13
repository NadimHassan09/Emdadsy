/**
 * M2-02a part 1 — client Orders table: "Contents" and "Latest movement" columns.
 * Client: "إظهار تفاصيل محتوى الشحنة وآخر حالة حركة للشحنة بشكل واضح في جدول الطلبات".
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  contentsSummary,
  contentsText,
  latestMovementRelative,
  latestMovementText,
  latestMovementTime,
  latestMovementTone,
} from './client-order-columns';

const page = () =>
  readFileSync(fileURLToPath(new URL('../pages/EcommerceOrdersPage.tsx', import.meta.url)), 'utf8');

describe('M2-02a C2 — contents text', () => {
  it('lists every product as "name × qty"', () => {
    const c = [
      { sku: 'A', name: 'عطر ورد', quantity: '2' },
      { sku: 'B', name: 'صابون', quantity: '1' },
      { sku: 'C', name: 'Soap & Co', quantity: '3' },
    ];
    expect(contentsText(c, true)).toBe('عطر ورد × 2، صابون × 1، Soap & Co × 3');
    expect(contentsText(c, false)).toBe('عطر ورد × 2, صابون × 1, Soap & Co × 3');
  });

  it('a deleted product shows its SKU, or a neutral word when nothing is left', () => {
    expect(contentsText([{ sku: 'SKU-9', name: null, quantity: '1' }], false)).toBe('SKU-9 × 1');
    expect(contentsText([{ sku: null, name: null, quantity: '1' }], false)).toBe('Deleted product × 1');
    expect(contentsText([{ sku: null, name: '  ', quantity: '1' }], true)).toBe('منتج محذوف × 1');
  });

  it('no products → "—"', () => {
    expect(contentsText([], false)).toBe('—');
    expect(contentsText(undefined, true)).toBe('—');
  });
});

describe('M2-02a C3 — latest movement text and time', () => {
  it('carrier text is shown as sent (already cleaned by the server)', () => {
    expect(
      latestMovementText({ source: 'carrier', text: 'وصلت الشحنة إلى مستودع في حلب', code: 'in_transit', at: '2026-11-04T09:30:00Z' }, true),
    ).toBe('وصلت الشحنة إلى مستودع في حلب');
  });

  it.each([
    ['in_transit', 'In transit', 'قيد النقل'],
    ['out_for_delivery', 'Out for delivery', 'خارج للتسليم'],
    ['delivered', 'Delivered', 'تم التسليم'],
    ['delivery_failed', 'Delivery failed', 'فشل التسليم'],
    ['returned_to_sender', 'Returned to sender', 'أعيد إلى المرسل'],
  ])('a carrier status code "%s" is translated', (code, en, ar) => {
    const m = { source: 'carrier' as const, text: null, code, at: '2026-11-04T09:30:00Z' };
    expect(latestMovementText(m, false)).toBe(en);
    expect(latestMovementText(m, true)).toBe(ar);
  });

  it('an unknown code is never shown raw', () => {
    const m = { source: 'carrier' as const, text: null, code: 'weird_code', at: null };
    expect(latestMovementText(m, false)).not.toContain('weird_code');
  });

  it('the fallback shows the translated order status', () => {
    expect(latestMovementText({ source: 'status', status: 'processing', at: '2026-11-02T10:00:00Z' }, true)).toBe('قيد المعالجة');
    expect(latestMovementText({ source: 'status', status: 'delivered', at: null }, false)).toBe('Delivered');
  });

  it('no movement → "—"', () => {
    expect(latestMovementText(null, false)).toBe('—');
    expect(latestMovementText(undefined, true)).toBe('—');
  });

  it('the time is readable, and empty when unknown', () => {
    expect(latestMovementTime({ source: 'status', status: 'processing', at: '2026-11-02T10:00:00Z' }, false)).toMatch(/2026|Nov/);
    expect(latestMovementTime({ source: 'status', status: 'processing', at: null }, false)).toBe('');
    expect(latestMovementTime(null, true)).toBe('');
  });
});

describe('M2-02a C1 — the Orders page', () => {
  it('has both columns, with Arabic headers', () => {
    const src = page();
    expect(src).toContain("{t('Contents')}");
    expect(src).toContain("{t('Latest movement')}");
    expect(src).toMatch(/Contents:\s*'محتوى الشحنة'/);
    expect(src).toMatch(/'Latest movement':\s*'آخر حركة'/);
  });

  it('C2: long text is cut on screen with the full text on hover', () => {
    const src = page();
    expect(src).toMatch(/title=\{contents\}/);
    expect(src).toMatch(/title=\{movement\}/);
    expect(src).toMatch(/truncate|line-clamp/);
  });

  it('the loading skeleton has the same number of columns as the table', () => {
    const src = page();
    // Owner 2026-12-12: Total became COD + Shipping fee; owner 2026-12-13: the Shipping fee column is removed.
    expect(src).toContain('allowBulkActions ? 8 : 7');
    expect(src).toContain("t('COD')");
    expect(src).not.toMatch(/<th[^>]*>\{t\('Shipping fee'\)\}<\/th>/);
    expect(src).not.toMatch(/moneyCell\(row\.shippingFee/);
    expect(src).not.toContain("t('Total')}</th>");
  });

  it('never shows a carrier field', () => {
    expect(page()).not.toMatch(/row\.carrier|trackingNumber/);
  });
});

describe('M2-02a C4 — easy to scan at a glance', () => {
  const lines = [
    { sku: 'A', name: 'Blue shirt', quantity: '2' },
    { sku: 'B', name: 'Cap', quantity: 1 },
    { sku: 'C', name: null, quantity: '3.0000' },
  ];

  it('shows the first product, its quantity, and how many more there are', () => {
    expect(contentsSummary(lines, false)).toEqual({
      first: 'Blue shirt',
      firstQty: '2',
      more: 2,
      full: 'Blue shirt × 2, Cap × 1, C × 3',
    });
    expect(contentsSummary(lines.slice(1, 2), true)).toMatchObject({ first: 'Cap', firstQty: '1', more: 0 });
  });

  it('no products → a dash and nothing else', () => {
    expect(contentsSummary([], false)).toEqual({ first: '—', firstQty: null, more: 0, full: '—' });
    expect(contentsSummary(undefined, true)).toMatchObject({ first: '—', more: 0 });
  });

  it('the dot uses the same colour key as the Status badge', () => {
    const c = (code: string | null) => latestMovementTone({ source: 'carrier', text: 'x', code, at: null });
    expect(c('delivered')).toBe('delivered');
    expect(c('in_transit')).toBe('shipped');
    expect(c('out_for_delivery')).toBe('out for delivery');
    // M1-01 (D-127): was 'failed delivery'. A failed attempt is a movement; the order is still Out for delivery.
    expect(c('delivery_failed')).toBe('out for delivery');
    expect(c('returned_to_sender')).toBe('returned');
    expect(c('returning_to_sender')).toBe('return pending receipt');
    expect(c(null)).toBe('shipped');
    expect(latestMovementTone({ source: 'status', status: 'delivered', at: null })).toBe('delivered');
    expect(latestMovementTone({ source: 'status', status: 'waiting_for_confirmation', at: null })).toBe('pending approval');
    expect(latestMovementTone(null)).toBe('draft');
  });

  it('recent times read as "x ago", old ones as a date, in both languages', () => {
    const now = Date.parse('2026-11-30T12:00:00Z');
    const at = (iso: string | null) => ({ source: 'status' as const, status: 'processing', at: iso });
    expect(latestMovementRelative(at('2026-11-30T09:00:00Z'), false, now)).toBe('3 hours ago');
    expect(latestMovementRelative(at('2026-11-30T11:59:40Z'), false, now)).toBe('now');
    expect(latestMovementRelative(at('2026-11-29T12:00:00Z'), false, now)).toBe('yesterday');
    expect(latestMovementRelative(at('2026-11-30T09:00:00Z'), true, now)).toMatch(/٣|3/);
    expect(latestMovementRelative(at('2026-10-01T09:00:00Z'), false, now)).toMatch(/Oct|2026/);
    expect(latestMovementRelative(at(null), false, now)).toBe('');
    expect(latestMovementRelative(at('nonsense'), false, now)).toBe('');
  });

  it('the page uses the summary, the dot and the relative time', () => {
    const src = page();
    expect(src).toContain('contentsSummary(');
    expect(src).toContain('latestMovementTone(');
    expect(src).toContain('latestMovementRelative(');
    expect(src).toMatch(/tabular-nums/);
  });
});

describe('Owner 2026-12-12 — COD and shipping fee cells', () => {
  it('shows 2 decimals with the currency, or a dash', async () => {
    const { moneyCell } = await import('./client-order-money');
    expect(moneyCell('25', 'USD')).toBe('25.00 USD');
    expect(moneyCell(4.5, 'USD')).toBe('4.50 USD');
    expect(moneyCell(null, 'USD')).toBe('—');
    expect(moneyCell(undefined, 'USD')).toBe('—');
  });

  it('the page never shows the carrier fee (internal)', () => {
    expect(page()).not.toMatch(/carrierCost|carrierFee/);
  });
});

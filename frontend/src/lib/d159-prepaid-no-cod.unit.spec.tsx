// @vitest-environment jsdom
/** D-159: a prepaid order has no COD, so no screen shows or uses a COD (or a 0) for it. */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { OmsWaybillData } from '../api/oms';
import { OmsWaybillView } from '../components/oms/OmsWaybillView';
import { orderCodForQuote } from './order-cod';

describe('D-159 the COD sent with a shipping price request', () => {
  it('is the COD only: a prepaid order asks for a price without COD, even when its products have prices', () => {
    expect(orderCodForQuote({ codAmount: null })).toBeNull();
    expect(orderCodForQuote({ codAmount: '' })).toBeNull();
    expect(orderCodForQuote(undefined)).toBeNull();
    expect(orderCodForQuote({ codAmount: '45.5' })).toBe(45.5);
  });
});

describe('D-159 the waybill on screen', () => {
  const waybill = (financials: object) =>
    ({
      orderId: 'o1', orderNumber: 'OMS-1', internalWaybillNumber: 'OMS-1', carrier: 'C', carrierTrackingNumber: 'A1',
      waybill: { printable: true, reason: null }, createdAt: '2026-12-26T00:00:00.000Z', qrCodeData: 'OMS-1',
      company: { id: 'c1', name: 'Co' }, recipient: { name: 'R', phone: '1', city: 'D', address: 'A' },
      sender: { name: 'Co', hub: 'Hub' }, items: [], totalQuantity: 0, financials,
    }) as unknown as OmsWaybillData;
  const html = (financials: object) => renderToStaticMarkup(<OmsWaybillView waybill={waybill(financials)} />);

  it('a prepaid order reads "prepaid" and has no COD cell', () => {
    const out = html({ codAmount: null, currency: 'USD', paymentMethod: 'PREPAID' });
    expect(out).toContain('مدفوع مسبقاً');
    expect(out).not.toContain('التحصيل عند الاستلام');
  });

  it('a COD order keeps its COD cell', () => {
    expect(html({ codAmount: 45, currency: 'USD', paymentMethod: 'COD' })).toContain('التحصيل عند الاستلام (COD)');
  });
});

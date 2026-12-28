/**
 * Owner 2026-12-16: the waybill shows the order COD only and prints a shipping fee only when the buyer
 * pays it; exports keep COD, EMDAD's shipping fee and the carrier fee in separate columns (no summed total).
 */
import { OmsWaybillService, waybillRecipientFeeText, waybillRecipientShippingFee } from './oms-waybill.service';
import { ADMIN_OMS_EXPORT_COLUMNS, adminOrderedColumnIds } from './admin-order-export.columns';
import { exportCarrierFee } from './oms-orders-csv.service';
import {
  CLIENT_OMS_EXPORT_COLUMNS,
  orderedColumnIds,
} from '../client-portal/order-export/client-order-export.columns';
import type { OmsWaybillData } from './oms-order.types';

describe('waybill shipping fee: only when the buyer pays', () => {
  const shipment = { shippingCost: '25000', currency: 'SYP_NEW', quotedAmount: '20000', quotedCurrency: 'SYP_NEW' };

  it.each(['sender', 'reseller', null, undefined])('EMDAD pays (%s): no fee on the waybill', (payer) => {
    expect(waybillRecipientShippingFee({ shippingPayer: payer as never }, shipment)).toEqual({
      show: false,
      amount: null,
      currency: null,
    });
  });

  it('buyer pays: the carrier fee in its own currency, never EMDAD fee', () => {
    expect(waybillRecipientShippingFee({ shippingPayer: 'receiver' }, shipment)).toEqual({
      show: true,
      amount: 25000,
      currency: 'SYP_NEW',
    });
  });

  it('buyer pays: manual cost wins, then carrier cost, then the first quote', () => {
    expect(
      waybillRecipientShippingFee(
        { shippingPayer: 'receiver' },
        { ...shipment, manualCostAmount: '4', manualCostCurrency: 'USD' },
      ),
    ).toEqual({ show: true, amount: 4, currency: 'USD' });
    expect(
      waybillRecipientShippingFee({ shippingPayer: 'receiver' }, { quotedAmount: '3', quotedCurrency: 'USD' }),
    ).toEqual({ show: true, amount: 3, currency: 'USD' });
  });

  it('buyer pays but no carrier fee yet: shown without an amount', () => {
    const fee = waybillRecipientShippingFee({ shippingPayer: 'receiver' }, null);
    expect(fee).toEqual({ show: true, amount: null, currency: null });
    expect(waybillRecipientFeeText(fee)).toBe('يدفعها المستلم');
    expect(waybillRecipientFeeText({ amount: 25000, currency: 'SYP_NEW' })).toBe('25,000 SYP_NEW');
  });
});

describe('waybill HTML', () => {
  const base = (fee?: OmsWaybillData['financials']['recipientShippingFee']): OmsWaybillData =>
    ({
      orderId: 'o1',
      orderNumber: 'OMS-2026-11251',
      internalWaybillNumber: 'OMS-2026-11251',
      carrier: 'شركة شحن',
      carrierTrackingNumber: 'AWB1',
      isCarrierAwbFromApi: true,
      shippingMethod: 'carrier',
      waybill: { printable: true, reason: null },
      createdAt: '2026-12-16T00:00:00.000Z',
      qrCodeData: 'OMS-2026-11251',
      company: { id: 'c1', name: 'Co' },
      recipient: { name: 'R', phone: '1', city: 'D', address: 'A' },
      sender: { name: 'Co', hub: 'Hub' },
      financials: {
        codAmount: 45,
        currency: 'USD',
        shippingFee: 3.5,
        paymentMethod: 'COD',
        total: 48.5,
        recipientShippingFee: fee,
      },
      items: [],
      totalQuantity: 0,
    }) as never;

  const service = new OmsWaybillService({} as never, {} as never);
  /** The COD table only (the page also embeds a base64 font, where digits appear by chance). */
  const codTable = (html: string) => {
    const start = html.indexOf('التحصيل عند الاستلام (COD)');
    const end = html.indexOf('طريقة الدفع', start);
    expect(start).toBeGreaterThan(-1);
    return html.slice(start, end);
  };

  it('EMDAD pays: COD 45 only, no shipping fee, no 3.5 and no 48.5', async () => {
    const html = await service.labelHtml(base({ show: false, amount: null, currency: null }));
    const cod = codTable(html);
    expect(cod).toContain('>45<');
    expect(html).not.toContain('أجور الشحن');
    expect(cod).not.toContain('3.5');
    expect(cod).not.toContain('48.5');
  });

  it('buyer pays: the fee cell shows the carrier fee', async () => {
    const html = await service.labelHtml(base({ show: true, amount: 25000, currency: 'SYP_NEW' }));
    expect(html).toContain('أجور الشحن على المستلم');
    expect(codTable(html)).toContain('25,000 SYP_NEW');
    expect(codTable(html)).not.toContain('48.5');
  });
});

describe('D-159 the waybill of a prepaid order has no COD', () => {
  const service = new OmsWaybillService({} as never, {} as never);
  const label = (financials: object) =>
    service.labelHtml({
      orderId: 'o1', orderNumber: 'OMS-1', internalWaybillNumber: 'OMS-1', carrier: 'C', carrierTrackingNumber: 'A1',
      isCarrierAwbFromApi: true, shippingMethod: 'carrier', waybill: { printable: true, reason: null },
      createdAt: '2026-12-26T00:00:00.000Z', qrCodeData: 'OMS-1', company: { id: 'c1', name: 'Co' },
      recipient: { name: 'R', phone: '1', city: 'D', address: 'A' }, sender: { name: 'Co', hub: 'Hub' },
      items: [], totalQuantity: 0, financials,
    } as never);

  it('prints "prepaid" in Arabic, without a COD cell or a 0', async () => {
    const html = await label({ codAmount: null, currency: 'USD', shippingFee: 3, paymentMethod: 'PREPAID', total: 0 });
    expect(html).toContain('مدفوع مسبقاً');
    expect(html).not.toContain('التحصيل عند الاستلام');
    expect(html).not.toContain('>0<');
  });

  it('a COD order whose COD staff set to 0 still prints its COD cell', async () => {
    const html = await label({ codAmount: 0, currency: 'USD', shippingFee: 3, paymentMethod: 'COD', total: 9 });
    expect(html).toContain('التحصيل عند الاستلام (COD)');
    expect(html).toContain('>0<');
  });
});

describe('order exports: COD and fees apart', () => {
  it('admin columns: COD, EMDAD fee and carrier fee; no Total or Subtotal', () => {
    const ids = ADMIN_OMS_EXPORT_COLUMNS.map((c) => c.id);
    expect(ids).toEqual(expect.arrayContaining(['cod_amount', 'shipping_fee', 'carrier_fee']));
    expect(ids).not.toContain('total');
    expect(ids).not.toContain('subtotal');
  });

  it('client columns: COD and EMDAD fee; no Total and no carrier fee', () => {
    const ids = CLIENT_OMS_EXPORT_COLUMNS.map((c) => c.id);
    expect(ids).toEqual(expect.arrayContaining(['cod_amount', 'shipping_fee']));
    expect(ids).not.toContain('total');
    expect(ids).not.toContain('carrier_fee');
  });

  it('a saved choice with the old Total gets COD + EMDAD fee in its place', () => {
    expect(adminOrderedColumnIds(ADMIN_OMS_EXPORT_COLUMNS, ['order_number', 'total', 'subtotal'])).toEqual([
      'order_number',
      'cod_amount',
      'shipping_fee',
    ]);
    expect(orderedColumnIds(CLIENT_OMS_EXPORT_COLUMNS, ['total', 'city'])).toEqual([
      'cod_amount',
      'shipping_fee',
      'city',
    ]);
  });

  it('carrier fee cell keeps the carrier currency', () => {
    expect(exportCarrierFee({ carrierCost: { originalAmount: '25000', originalCurrency: 'SYP_NEW' } })).toBe(
      '25000 SYP', // D-166: a file never shows the database code
    );
    expect(exportCarrierFee({ carrierCost: null })).toBe('');
  });
});

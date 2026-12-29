/**
 * Owner 2026-12-16: the waybill shows the order COD only and prints a shipping fee only when the buyer
 * pays it; exports keep COD, EMDAD's shipping fee and the carrier fee in separate columns (no summed total).
 */
import * as XLSX from 'xlsx';

import { OmsWaybillService, waybillRecipientFeeText, waybillRecipientShippingFee } from './oms-waybill.service';
import { ADMIN_OMS_EXPORT_COLUMNS, adminOrderedColumnIds } from './admin-order-export.columns';
import { exportCarrierFee } from './oms-orders-csv.service';
import {
  CLIENT_OMS_EXPORT_COLUMNS,
  orderedColumnIds,
} from '../client-portal/order-export/client-order-export.columns';
import type { OmsWaybillData } from './oms-order.types';

const LIRA = 'ليرة سورية جديدة';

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
      currency: LIRA, // D-160: paper says the full name, never the database code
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
    expect(waybillRecipientFeeText({ amount: 25000, currency: LIRA })).toBe(`25,000 ${LIRA}`);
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
    const html = await service.labelHtml(base({ show: true, amount: 25000, currency: LIRA }));
    expect(html).toContain('أجور الشحن على المستلم');
    expect(codTable(html)).toContain(`25,000 ${LIRA}`);
    expect(codTable(html)).not.toContain('48.5');
  });
});

describe('D-168 the waybill of a lira order (A13)', () => {
  const order = (over: object = {}) => ({
    id: 'o1', companyId: 'c1', orderNumber: 'OMS-1', createdAt: new Date('2026-12-28'), status: 'READY_TO_SHIP', company: { id: 'c1', name: 'Co' }, lines: [],
    recipientName: 'R', recipientPhone: '1', city: 'دمشق', paymentMethod: 'COD', codAmount: '3000', currency: 'SYP_NEW', shippingFee: '3.5', shippingPayer: 'sender',
    outboundOrderId: 'b1', outboundOrder: { id: 'b1', carrierShipments: [] as object[] }, ...over,
  });
  const fee = (shippingCost: string, currency: string | null) =>
    ({ shippingPayer: 'receiver', outboundOrder: { id: 'b1', carrierShipments: [{ id: 's1', status: 'created', externalAwb: 'A1', shippingCost, currency }] } });
  const user = { role: 'super_admin', companyId: null } as never;
  const made = async (over: object = {}) => {
    const row = order(over);
    const s = new OmsWaybillService({ omsOrder: { findUnique: async () => row, findFirst: async () => row, findMany: async () => [row] }, shippingOriginAddress: { findUnique: async () => null }, carrierShipment: { findFirst: async () => row.outboundOrder.carrierShipments[0] ?? null } } as never, {} as never);
    const data = await s.getWaybillData('o1', user);
    const sheet = XLSX.read((await s.exportWaybillsExcel(['o1'], user)).buffer).Sheets['البولايص'];
    return { data, html: await s.labelHtml(data), row: XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet)[0] };
  };
  /** The page without its embedded font. */
  const words = (html: string) => html.slice(html.indexOf('</style>')).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

  it('COD 3,000 and the full name, on the paper and in the list (two columns); the database code nowhere', async () => {
    const { data, html, row } = await made();
    expect(words(html)).toContain(`3,000 ${LIRA}`);
    expect([row['مبلغ COD'], row['العملة']]).toEqual([3000, LIRA]);
    expect(JSON.stringify([data, row]) + html).not.toContain('SYP_NEW');
  });
  it('prepaid: "prepaid" in Arabic, no COD and no currency beside it', async () => {
    const { html, row } = await made({ paymentMethod: 'PREPAID', codAmount: null });
    expect(words(html)).toContain('مدفوع مسبقاً');
    expect(words(html)).not.toContain('التحصيل عند الاستلام');
    expect(row['مبلغ COD']).toBe('—');
  });
  it.each(['USD', 'EUR', null])('the recipient pays and the carrier priced it in %s: said without an amount', async (currency) => {
    const { html, row } = await made(fee('3.5', currency));
    expect(words(html)).toContain('يدفعها المستلم');
    expect(words(html)).not.toContain('3.5');
    expect(row['أجور الشحن على المستلم']).toBe('يدفعها المستلم');
  });
  it.each(['SYP_NEW', 'SYP'])('the recipient pays 480 %s: 480 and the name', async (currency) => {
    const { html, row } = await made(fee('480', currency));
    expect(words(html)).toContain(`480 ${LIRA}`);
    expect(row['أجور الشحن على المستلم']).toBe(`480 ${LIRA}`);
  });
  it('a dollar order: 45.5 USD and 3.5 USD as before', async () => {
    const { html, row } = await made({ codAmount: '45.50', currency: 'USD', ...fee('3.5', 'USD') });
    expect(words(html)).toMatch(/45\.5 USD.*3\.5 USD/);
    expect([row['مبلغ COD'], row['العملة'], row['أجور الشحن على المستلم']]).toEqual([45.5, 'USD', '3.5 USD']);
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

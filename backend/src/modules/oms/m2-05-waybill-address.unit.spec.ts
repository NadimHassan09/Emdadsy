import * as XLSX from 'xlsx';

import type { AuthPrincipal } from '../../common/auth/current-user.types';
import { waybillAddressText } from './oms-waybill-address';
import { OmsWaybillService } from './oms-waybill.service';

/**
 * M2-05: the waybill printed only the neighbourhood (`addressLine1`), never the detailed street
 * (`addressLine2`). The label, its screen preview and the Excel export now print the full address,
 * once, and a long address still fits the 10 × 15 cm label (layout: oms-waybill-layout probe).
 */
const base = {
  city: 'دمشق',
  district: 'المزة',
  addressLine1: 'حي الشيخ سعد',
  addressLine2: 'شارع الجلاء، بناء 3، طابق 2',
  destinationAddress: '',
};

describe('M2-05 — waybillAddressText (one rule for label, preview and Excel)', () => {
  it('neighbourhood and street both printed, in that order', () => {
    expect(waybillAddressText(base)).toBe('حي الشيخ سعد، شارع الجلاء، بناء 3، طابق 2');
  });

  it.each([null, undefined, '', '   '])('empty street (%p) → neighbourhood only, no trailing comma, no "null"', (street) => {
    const text = waybillAddressText({ ...base, addressLine2: street });
    expect(text).toBe('حي الشيخ سعد');
    expect(text).not.toMatch(/null|undefined|،\s*$|,\s*$/);
  });

  it('street only (no neighbourhood) → street', () => {
    expect(waybillAddressText({ ...base, addressLine1: null })).toBe('شارع الجلاء، بناء 3، طابق 2');
  });

  it('old order with only destinationAddress → that text', () => {
    expect(
      waybillAddressText({ city: 'حلب', district: null, addressLine1: null, addressLine2: null, destinationAddress: ' الجميلية، قرب الجامع ' }),
    ).toBe('الجميلية، قرب الجامع');
  });

  it('nothing at all → empty (the label then prints no address line)', () => {
    expect(waybillAddressText({ city: 'حلب', district: null, addressLine1: null, addressLine2: null, destinationAddress: '' })).toBe('');
  });

  it('street equal to the neighbourhood (spaces / case differ) → printed once', () => {
    expect(waybillAddressText({ ...base, addressLine1: 'Al Mazzeh  Villas', addressLine2: 'al mazzeh villas' })).toBe('Al Mazzeh  Villas');
  });

  it('street that already contains the neighbourhood → the street once, neighbourhood not repeated', () => {
    expect(waybillAddressText({ ...base, addressLine2: 'حي الشيخ سعد - شارع الجلاء' })).toBe('حي الشيخ سعد - شارع الجلاء');
  });

  it('neighbourhood equal to the city or district printed on the line above → not repeated', () => {
    expect(waybillAddressText({ ...base, addressLine1: 'المزة' })).toBe('شارع الجلاء، بناء 3، طابق 2');
    expect(waybillAddressText({ ...base, addressLine1: 'دمشق', addressLine2: null })).toBe('');
  });

  it('Arabic, English, mixed text and Arabic digits are kept as written (trimmed)', () => {
    expect(waybillAddressText({ ...base, addressLine1: ' Mezzeh 86 ', addressLine2: 'بناء ١٢ - Floor 3 ' })).toBe(
      'Mezzeh 86، بناء ١٢ - Floor 3',
    );
  });
});

describe('M2-05 — the label data, HTML and Excel use the full address', () => {
  const user: AuthPrincipal = {
    id: 'user-1',
    companyId: 'comp-1',
    role: 'wh_operator',
    tenantScope: 'restricted',
    authorizedCompanyIds: ['comp-1'],
  } as AuthPrincipal;

  const order = {
    id: 'oms-1',
    orderNumber: 'OMS-1',
    status: 'ready_to_ship',
    outboundOrderId: null,
    carrier: null,
    trackingNumber: null,
    shippingServiceId: null,
    createdAt: new Date('2026-10-21T00:00:00Z'),
    recipientName: 'علي',
    recipientPhone: '0999',
    ...base,
    deliveryInstructions: '',
    notes: '',
    codAmount: 0,
    currency: 'USD',
    shippingFee: 0,
    paymentMethod: 'COD',
    subtotal: 10,
    company: { id: 'comp-1', name: 'Co', tradeName: 'Co', logoUrl: null, contactPhone: '' },
    lines: [],
    outboundOrder: null,
  };

  function build(o: Record<string, unknown> = order) {
    const prisma = {
      omsOrder: { findFirst: jest.fn().mockResolvedValue(o), findMany: jest.fn().mockResolvedValue([o]) },
      carrierShipment: { findFirst: jest.fn().mockResolvedValue(null) },
      shippingOriginAddress: { findUnique: jest.fn().mockResolvedValue({ street: 'Hub St', district: '', city: 'Aleppo' }) },
    };
    return new OmsWaybillService(prisma as never, { renderHtml: jest.fn(), logo: '' } as never);
  }

  it('label data (PDF and screen preview share it) carries neighbourhood + street', async () => {
    const data = await build().getWaybillData('oms-1', user);
    expect(data.recipient.address).toBe('حي الشيخ سعد، شارع الجلاء، بناء 3، طابق 2');
    expect(data.recipient.city).toBe('دمشق');
    expect(data.recipient.district).toBe('المزة');
  });

  it('label HTML prints the street', async () => {
    const service = build();
    const html = await service.labelHtml(await service.getWaybillData('oms-1', user));
    expect(html).toContain('شارع الجلاء، بناء 3، طابق 2');
  });

  it('HTML characters in the street are escaped, never injected', async () => {
    const service = build({ ...order, addressLine2: 'شارع <script>alert(1)</script> & Co' });
    const html = await service.labelHtml(await service.getWaybillData('oms-1', user));
    expect(html).not.toContain('<script>alert(1)');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; Co');
  });

  it('the address block is printed in full (owner 2026-12-13: no line limit), breaks long words, and shrinks for long text', async () => {
    const service = build({ ...order, addressLine2: 'ش'.repeat(400) });
    const html = await service.labelHtml(await service.getWaybillData('oms-1', user));
    const block = html.match(/<div[^>]*data-waybill-address[^>]*>/)?.[0] ?? '';
    expect(block).not.toContain('line-clamp');
    expect(html).toContain('ش'.repeat(400));
    expect(block).toContain('overflow-wrap: anywhere');
    expect(block).toMatch(/font-size: 8px/);
    const short = await service.labelHtml(await build().getWaybillData('oms-1', user));
    expect(short.match(/<div[^>]*data-waybill-address[^>]*>/)?.[0]).toMatch(/font-size: 9px/);
  });

  it('no address at all → no empty address line, no "—" placeholder', async () => {
    const service = build({ ...order, addressLine1: null, addressLine2: null, destinationAddress: '' });
    const data = await service.getWaybillData('oms-1', user);
    expect(data.recipient.address).toBe('');
    expect(await service.labelHtml(data)).not.toContain('data-waybill-address');
  });

  it('Excel export: the address column is the same text as the label', async () => {
    const { buffer } = await build().exportWaybillsExcel(['oms-1'], user);
    const sheet = XLSX.read(buffer, { type: 'buffer' });
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet.Sheets[sheet.SheetNames[0]]);
    expect(rows[0]['العنوان']).toBe('حي الشيخ سعد، شارع الجلاء، بناء 3، طابق 2');
    expect(rows[0]['المدينة']).toBe('دمشق');
    expect(rows[0]['الحي/المنطقة']).toBe('المزة');
  });
});

/**
 * M2-03 — WhatsApp button for admins on the order detail page.
 * Client: "زر واتساب السريع للأدمن: إضافة أيقونة واتساب على معلومات الزبون تفتح رسالة ثابتة جاهزة
 * للأدمن تتضمن: (لديك طلب خارج من مستودعات إمداد + الاسم + العنوان + تفاصيل المنتج)".
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  WHATSAPP_HEADER,
  WHATSAPP_MAX_PRODUCTS,
  buildWhatsAppLink,
  buildWhatsAppMessage,
  whatsAppButtonProps,
  type WhatsAppOrderInput,
} from './whatsapp-link';

const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');

let lineSeq = 0;
function line(name: string | null, qty: string, sku = `SKU-${++lineSeq}`) {
  return {
    id: `l-${lineSeq}`,
    productId: `p-${lineSeq}`,
    requestedQuantity: qty,
    product: name === null ? undefined : { id: `p-${lineSeq}`, sku, name },
  } as unknown as WhatsAppOrderInput['lines'][number];
}

function order(over: Partial<WhatsAppOrderInput> = {}): WhatsAppOrderInput {
  return {
    recipientName: 'أحمد علي',
    recipientPhone: '0944123456',
    shippingPhoneCountry: 'SY',
    city: 'دمشق',
    district: 'المزة',
    addressLine1: 'فيلات غربية',
    addressLine2: 'شارع الجلاء، بناء 4',
    destinationAddress: null,
    lines: [line('عطر ورد', '2')],
    ...over,
  } as WhatsAppOrderInput;
}

/** The number part of the link: wa.me/<digits>. */
function waNumber(o: WhatsAppOrderInput): string | null {
  const r = buildWhatsAppLink(o);
  if (!r.ok) return null;
  return new URL(r.url).pathname.slice(1);
}

function decodedText(o: WhatsAppOrderInput): string {
  const r = buildWhatsAppLink(o);
  if (!r.ok) throw new Error(`no link: ${r.reason}`);
  const url = new URL(r.url);
  expect(url.origin).toBe('https://wa.me');
  return url.searchParams.get('text') ?? '';
}

describe('M2-03 A — the number', () => {
  it.each(['+963 944 123 456', '00963944123456', '0944123456', '944123456', '963944123456'])(
    'A1: "%s" gives wa.me/963944123456',
    (phone) => {
      expect(waNumber(order({ recipientPhone: phone }))).toBe('963944123456');
    },
  );

  it('A1: the link is exactly https://wa.me/<digits>?text=…', () => {
    const r = buildWhatsAppLink(order());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.url).toMatch(/^https:\/\/wa\.me\/963944123456\?text=/);
  });

  it('A2: Arabic digits are read', () => {
    expect(waNumber(order({ recipientPhone: '٠٩٤٤١٢٣٤٥٦' }))).toBe('963944123456');
  });

  it.each(['0944-123-456', '(0944) 123 456', '+963 (944) 123-456'])(
    'A3: spaces, dashes and brackets are ignored: "%s"',
    (phone) => {
      expect(waNumber(order({ recipientPhone: phone }))).toBe('963944123456');
    },
  );

  it('A4: a Turkish number with country TR stays Turkish', () => {
    expect(waNumber(order({ recipientPhone: '+90 532 123 45 67', shippingPhoneCountry: 'TR' }))).toBe(
      '905321234567',
    );
    expect(waNumber(order({ recipientPhone: '05321234567', shippingPhoneCountry: 'TR' }))).toBe(
      '905321234567',
    );
  });

  it('A5: without a country code the order phone country is used, else Syria', () => {
    expect(waNumber(order({ recipientPhone: '05321234567', shippingPhoneCountry: 'TR' }))).toBe('905321234567');
    expect(waNumber(order({ recipientPhone: '0944123456', shippingPhoneCountry: null }))).toBe('963944123456');
    expect(waNumber(order({ recipientPhone: '0944123456', shippingPhoneCountry: '' }))).toBe('963944123456');
  });

  it('A7 (found in E1): a foreign number stored with its country code but no "+" and no country', () => {
    expect(waNumber(order({ recipientPhone: '905321234567', shippingPhoneCountry: null }))).toBe('905321234567');
    expect(waNumber(order({ recipientPhone: '4915123456789', shippingPhoneCountry: null }))).toBe('4915123456789');
  });

  it('A7: a wrong-length Syrian number is still refused, never guessed as another country', () => {
    expect(buildWhatsAppLink(order({ recipientPhone: '094412345', shippingPhoneCountry: null }))).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(buildWhatsAppLink(order({ recipientPhone: '09441234567', shippingPhoneCountry: null }))).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });

  it.each([
    ['', 'empty'],
    [null, 'empty'],
    [undefined, 'empty'],
    ['   ', 'empty'],
    ['0944', 'invalid'],
    ['abcdefg', 'invalid'],
    ['09441234567890123', 'invalid'],
  ])('A6: phone %j gives no link (reason %s)', (phone, reason) => {
    const r = buildWhatsAppLink(order({ recipientPhone: phone as string | null }));
    expect(r).toEqual({ ok: false, reason });
  });
});

describe('M2-03 B — the message', () => {
  it('B1: header, name, address, products, in the client order', () => {
    const text = buildWhatsAppMessage(order());
    const lines = text.split('\n');
    expect(lines[0]).toBe(WHATSAPP_HEADER);
    expect(WHATSAPP_HEADER).toBe('لديك طلب خارج من مستودعات إمداد');
    const iName = lines.findIndex((l) => l.includes('أحمد علي'));
    const iAddr = lines.findIndex((l) => l.includes('المزة'));
    const iProd = lines.findIndex((l) => l.includes('عطر ورد'));
    expect(iName).toBeGreaterThan(0);
    expect(iAddr).toBeGreaterThan(iName);
    expect(iProd).toBeGreaterThan(iAddr);
  });

  it('B1: the address joins governorate, city, neighbourhood and street', () => {
    const text = buildWhatsAppMessage(order());
    expect(text).toContain('دمشق، المزة، فيلات غربية، شارع الجلاء، بناء 4');
  });

  it('B2: empty address parts are skipped; never "null" or "undefined" or empty lines', () => {
    for (const o of [
      order({ addressLine2: null }),
      order({ addressLine2: '   ', district: '' }),
      order({ recipientName: null }),
      order({ city: null, district: null, addressLine1: null, addressLine2: null }),
    ]) {
      const text = buildWhatsAppMessage(o);
      expect(text).not.toMatch(/null|undefined/);
      expect(text).not.toMatch(/\n\s*\n/);
      expect(text).not.toMatch(/،\s*،|،\s*$|^\s*،/m);
    }
    expect(buildWhatsAppMessage(order({ addressLine2: null }))).toContain('دمشق، المزة، فيلات غربية');
  });

  it('B2: with no address parts, the stored destination address is used', () => {
    const text = buildWhatsAppMessage(
      order({ city: null, district: null, addressLine1: null, addressLine2: null, destinationAddress: 'حلب - الفرقان' }),
    );
    expect(text).toContain('حلب - الفرقان');
  });

  it('B3: each product is "name × qty"; quantities without trailing zeros', () => {
    const text = buildWhatsAppMessage(order({ lines: [line('عطر ورد', '2.0000'), line('صابون', '1')] }));
    expect(text).toContain('عطر ورد × 2');
    expect(text).toContain('صابون × 1');
  });

  it('B3: a deleted product shows its SKU instead', () => {
    const noName = { ...line(null, '3'), product: { sku: 'SKU-OLD', name: '' } } as unknown as WhatsAppOrderInput['lines'][number];
    const text = buildWhatsAppMessage(order({ lines: [noName] }));
    expect(text).toContain('SKU-OLD × 3');
  });

  it('B4: an order with no products has no product section', () => {
    const text = buildWhatsAppMessage(order({ lines: [] }));
    expect(text).not.toContain('المنتجات');
    expect(text.split('\n').at(-1)).toContain('المزة');
  });

  it('B5: more than 10 products → first 10, then "+N"', () => {
    expect(WHATSAPP_MAX_PRODUCTS).toBe(10);
    const many = Array.from({ length: 13 }, (_, i) => line(`منتج ${i + 1}`, '1'));
    const text = buildWhatsAppMessage(order({ lines: many }));
    expect(text).toContain('منتج 10 × 1');
    expect(text).not.toContain('منتج 11 × 1');
    expect(text).toContain('+3');
    const ten = Array.from({ length: 10 }, (_, i) => line(`منتج ${i + 1}`, '1'));
    expect(buildWhatsAppMessage(order({ lines: ten }))).not.toMatch(/\+\d/);
  });

  it('B6: special characters round-trip exactly through the link', () => {
    const o = order({
      recipientName: 'Tom & Jerry? #1 + "x" 😀',
      addressLine2: 'line1\nline2 100% = ok/yes',
      lines: [line('Soap & Co #2 + more?', '1')],
    });
    expect(decodedText(o)).toBe(buildWhatsAppMessage(o));
    const r = buildWhatsAppLink(o);
    if (r.ok) expect(r.url.split('?text=')[1]).not.toMatch(/[ &#?+\n]/);
  });

  it('B7: the longest real address (569 characters) with 5 products builds a working link', () => {
    const longAddress = 'شارع '.repeat(114).slice(0, 569);
    const o = order({ addressLine2: longAddress, lines: Array.from({ length: 5 }, (_, i) => line(`منتج طويل الاسم ${i}`.padEnd(64, 'ا'), '2')) });
    const text = decodedText(o);
    expect(text).toContain(longAddress);
    expect(text.split('\n').filter((l) => l.includes(' × ')).length).toBe(5);
  });
});

describe('M2-03 C — the button', () => {
  it('C1: a valid phone opens WhatsApp in a new tab safely, with a label', () => {
    const p = whatsAppButtonProps(order(), false);
    expect(p.disabled).toBe(false);
    expect(p.href).toMatch(/^https:\/\/wa\.me\/963944123456\?text=/);
    expect(p.target).toBe('_blank');
    expect(p.rel).toBe('noopener noreferrer');
    expect(p.label).toMatch(/WhatsApp/);
    expect(whatsAppButtonProps(order(), true).label).toMatch(/واتساب/);
  });

  it('C2: a missing or invalid phone greys the icon out and says why', () => {
    const empty = whatsAppButtonProps(order({ recipientPhone: '' }), false);
    expect(empty.disabled).toBe(true);
    expect(empty.href).toBeUndefined();
    expect(empty.title).toMatch(/no phone/i);
    const bad = whatsAppButtonProps(order({ recipientPhone: '0944' }), true);
    expect(bad.disabled).toBe(true);
    expect(bad.title).toMatch(/غير صالح/);
  });

  it('C3: the page change is the import and one line next to Phone', () => {
    const page = read('../pages/OmsOrderDetailPage.tsx');
    expect(page).toContain("import { WhatsAppButton } from '../components/oms/WhatsAppButton';");
    expect(page.match(/<WhatsAppButton\b/g)?.length).toBe(1);
    const phoneField = page.indexOf('<Field label="Phone"');
    const button = page.indexOf('<WhatsAppButton');
    expect(phoneField).toBeGreaterThan(-1);
    expect(Math.abs(button - phoneField)).toBeLessThan(200);
  });

  it('C1: the button component uses the props helper (no own phone rules)', () => {
    const btn = read('../components/oms/WhatsAppButton.tsx');
    expect(btn).toContain('whatsAppButtonProps(');
    expect(btn).not.toMatch(/963|wa\.me/);
    expect(btn).toContain('fa-whatsapp');
  });
});

describe('M2-03 D — no regressions', () => {
  it('D1: the phone text and "Copy shipment info" are unchanged', () => {
    const page = read('../pages/OmsOrderDetailPage.tsx');
    expect(page).toMatch(/<Field label="Phone"[^\n]*\{order\.recipientPhone \?\? '—'\}/);
    expect(page).toContain('`Phone: ${order.recipientPhone ?? \'—\'}`');
    expect(page).toContain('Copy shipment info');
  });
});

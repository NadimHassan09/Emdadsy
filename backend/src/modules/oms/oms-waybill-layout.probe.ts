import { existsSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import type { Browser, Page, PuppeteerNode } from 'puppeteer';

import { PdfService, resolveChromeExecutable } from '../../pdf/pdf.service';
import type { OmsWaybillData } from './oms-order.types';
import { waybillAddressText, waybillDistrictText, waybillNotesText } from './oms-waybill-address';
import { OmsWaybillService } from './oms-waybill.service';

/**
 * Renders real labels in Chromium and reports, per case, what the printed labels show. Used by
 * oms-waybill-layout.unit.spec.ts. Owner 2026-12-13: nothing on a label may be clipped or dropped —
 * a label tightens its spacing to fit, and products / notes that still do not fit continue on the
 * next label of the same order.
 *
 * "Clipped" is checked generically, not per field: every glyph and image of every label must lie
 * inside the label and inside every ancestor box that hides its overflow. The cases use the largest
 * values found in production (read-only query, 2026-12-13) and the shapes a store can send.
 */
const importPuppeteer = new Function('return import("puppeteer")') as () => Promise<{
  default: PuppeteerNode;
}>;

/** Largest real values in production on 2026-12-13. */
const PROD_MAX = {
  recipientName: 96,
  city: 220,
  district: 167,
  street: 546,
  notes: 617,
  productName: 65,
  productWord: 64, // longest run without a space in a product name
  sku: 19,
  quantity: 150,
  cod: 10_000,
};

const LIRA_MAX = {
  codAmount: 99_999_999, currency: 'ليرة سورية جديدة', shippingFee: 3.5, paymentMethod: 'COD', total: 0,
  recipientShippingFee: { show: true, amount: 25_000, currency: 'ليرة سورية جديدة' },
};

const text = (seed: string, length: number) => seed.repeat(Math.ceil(length / seed.length)).slice(0, length);

function fixture(productCount: number, over: Partial<OmsWaybillData> = {}): OmsWaybillData {
  const items = Array.from({ length: productCount }, (_, index) => ({
    id: `line-${index + 1}`,
    name: `منتج تجريبي ${index + 1}`,
    sku: `SKU-${index + 1}`,
    quantity: 1,
    price: 10,
  }));
  return {
    orderId: 'order-1',
    orderNumber: 'OMS-2026-03301',
    internalWaybillNumber: 'EMD-OMS-2026-03301',
    carrier: 'إمداد اكسبرس (داخلي)',
    isCarrierAwbFromApi: false,
    shippingMethod: 'manual',
    waybill: { printable: true, reason: null },
    createdAt: '2026-08-23T00:00:00.000Z',
    qrCodeData: 'OMS-2026-03301',
    company: { id: 'c1', name: 'Mr jad' },
    recipient: {
      name: 'محمد الحريري',
      phone: '+963931655392',
      city: 'القنيطرة',
      district: 'خان أرنبة',
      address: 'خان أرنبة',
    },
    sender: { name: 'Mr jad', hub: 'مستودع إمداد المركزي — دمشق' },
    financials: { codAmount: 85, currency: 'USD', shippingFee: 0, paymentMethod: 'COD', total: 85 },
    items,
    totalQuantity: items.reduce((sum, item) => sum + item.quantity, 0),
    ...over,
  } as OmsWaybillData;
}

const withRecipient = (d: OmsWaybillData, recipient: Partial<OmsWaybillData['recipient']>): OmsWaybillData =>
  ({ ...d, recipient: { ...d.recipient, ...recipient } }) as OmsWaybillData;
const withOrder = (d: OmsWaybillData, orderNumber: string): OmsWaybillData =>
  ({ ...d, orderId: orderNumber, orderNumber, internalWaybillNumber: `EMD-${orderNumber}`, qrCodeData: orderNumber }) as OmsWaybillData;

// The longest real street is 546 characters; some have long runs without spaces (M2-05).
const LONG_ADDRESS = `حي الشيخ سعد، ${'شارع الجلاء بناء رقم ٣ '.repeat(22)}${'ب'.repeat(200)}`;
// Production label of 2026-12-13 (sender address and the 3rd recipient line cut, 4th product missing).
const SCREENSHOT_CASE = (): OmsWaybillData =>
  fixture(4, {
    sender: { name: 'PLAZA-ECOMMERCE', phone: '0020 10 23647534', hub: 'فئة ٢، الشيخ نجار، حلب، المنطقة الصناعية، المستودع رقم ١٤ بجانب محطة الوقود الرئيسية' } as never,
    recipient: {
      name: 'Dema Badoor',
      phone: '+963995331869',
      city: 'حمص',
      district: 'مركز حمص',
      address:
        'أبل - مركز حمص، حمص، حمص مركز حمص الارمن تقاطع زيدل مول مرحبا في حال الرفض يتم خصم حق التوصيل من الزبون، الرجاء الاتصال قبل الوصول بساعة، الطابق الثالث فوق محل الألبسة',
      instructions: 'حمص مركز حمص الأرمن تقاطع زيدل مول مرحبا وزن 80ك، يرجى الاتصال قبل التسليم والتأكد من هوية المستلم',
    } as never,
    items: [
      { id: 'a', name: 'بنطلون كلاسيك اسود 3xl', sku: 'BKB3XL', quantity: 1, price: 10 },
      { id: 'b', name: 'بنطلون كلاسيك رمادى 3xl', sku: 'BKR3XL', quantity: 1, price: 10 },
      { id: 'c', name: 'بنطلون كلاسيك زيتى 3xl', sku: 'BKZ3XL', quantity: 1, price: 10 },
      { id: 'd', name: 'بنطلون كلاسيك كحلي 3xl', sku: 'BKK3XL', quantity: 1, price: 10 },
    ] as never,
    totalQuantity: 4,
  });

/** Every field at its production maximum at once, on a carrier label with both barcodes. */
const PROD_MAX_CASE = (): OmsWaybillData => {
  const items = Array.from({ length: 5 }, (_, i) => ({
    id: `m${i}`,
    name: `${text('بنطلونكلاسيك', PROD_MAX.productWord)}`.slice(0, PROD_MAX.productName),
    sku: text(`SKU${i}X`, PROD_MAX.sku),
    quantity: PROD_MAX.quantity,
    price: 10,
  }));
  return fixture(0, {
    carrier: 'سيلا سوريا للشحن السريع والتوصيل',
    shippingMethod: 'carrier',
    isCarrierAwbFromApi: true,
    carrierTrackingNumber: 'SILA-SY-2026-0000123456789',
    recipient: {
      name: text('عبد الرحمن محمد الحريري ', PROD_MAX.recipientName),
      phone: '+963931655392',
      city: text('ريف دمشق الغربي ', PROD_MAX.city),
      district: text('قدسيا الضاحية ', PROD_MAX.district),
      address: LONG_ADDRESS.slice(0, PROD_MAX.street),
      instructions: text('يرجى الاتصال قبل الوصول بساعة والتأكد من هوية المستلم ', PROD_MAX.notes),
    },
    financials: { codAmount: PROD_MAX.cod, currency: 'USD', shippingFee: 12.5, paymentMethod: 'COD', total: PROD_MAX.cod },
    items,
    totalQuantity: items.length * PROD_MAX.quantity,
  } as never);
};

/**
 * The distinct shapes among the 25 production orders with the most label text (read-only query,
 * 2026-12-13), as field lengths:
 * name, city, district, address line 1, address line 2, notes, product lines, longest product name.
 * Only the lengths left the server. Where a store sent the same text into several fields (city =
 * district = line 1 in all 429 long-city orders) the rebuilt order does too, and goes through the
 * same address rules as a real order.
 */
const REAL_TOP: number[][] = [
  [17, 3, 9, 5, 546, 617, 1, 34], [5, 167, 167, 167, 0, 172, 1, 20], [4, 4, 11, 14, 293, 341, 1, 20],
  [17, 4, 9, 4, 292, 340, 1, 28], [9, 220, 110, 110, 0, 115, 1, 20], [14, 129, 129, 129, 0, 134, 1, 20],
  [15, 130, 130, 130, 0, 130, 1, 20], [16, 120, 120, 120, 0, 125, 1, 20], [13, 4, 154, 154, 154, 0, 1, 46],
  [19, 180, 90, 90, 0, 90, 1, 20], [17, 176, 88, 88, 0, 94, 1, 20],
];
function realOrder(index: number, [n, c, d, a1, a2, nt, lines, pn]: number[]): OmsWaybillData {
  const city = text('ريف دمشق قدسيا الضاحية بناء ٣ ', c);
  // Same length as a longer field: the store copied (part of) the same text.
  const same = (len: number) => (len && len <= c ? city.slice(0, len) : text('حي المزة شارع الجلاء جانب الجامع ', len));
  const district = same(d);
  const address1 = d === a1 ? district : same(a1);
  const address2 = a2 === a1 ? address1 : text('بناء رقم ٧ الطابق الثاني قرب الصيدلية ', a2);
  const order = { city, district, addressLine1: address1, addressLine2: address2, notes: nt === c ? city : nt > c && c > 60 ? `${city} ${text('وزن 80ك ', nt - c - 1)}` : text('يرجى الاتصال قبل الوصول ', nt) };
  const items = Array.from({ length: lines }, (_, i) => ({ id: `r${i}`, name: text('بنطلون كلاسيك رجالي اسود ', pn), sku: `REAL-${i + 1}`, quantity: 1, price: 1 }));
  return withOrder(
    fixture(0, {
      recipient: { name: text('عبد الرحمن الحريري ', n), phone: '+963931655392', city, district: waybillDistrictText(order), address: waybillAddressText(order), instructions: waybillNotesText(order) },
      items,
      totalQuantity: items.length,
    } as never),
    `OMS-REAL-${index + 1}`,
  );
}

async function launchBrowser(): Promise<Browser> {
  const puppeteer = (await importPuppeteer()).default;
  const executablePath = [process.env.PUPPETEER_EXECUTABLE_PATH, resolveChromeExecutable(), '/usr/bin/google-chrome-stable', '/usr/bin/chromium']
    .find((candidate) => candidate && existsSync(candidate));
  return puppeteer.launch({ headless: true, executablePath, args: ['--no-sandbox', '--disable-setuid-sandbox'] });
}

type LabelReport = {
  label: string; // data-label (order number, or order#part)
  order: string; // the order number the label shows
  page: string; // "k/n", or "" for a one-label order
  rows: number[]; // the product row numbers printed on this label
  zoomed: boolean;
  qrMm: number; // printed size of the smallest QR on the label (0 = none)
  clipped: string[]; // text / images outside the label or outside a box that hides overflow
  brokenHeaders: string[]; // table headers or numbers wrapped onto a second line
  outOfFrame: string[]; // images (QR, logo) sticking out of the bordered box they sit in
};
type CaseReport = {
  pages: number;
  labels: LabelReport[];
  text: string;
  missing: string[];
  widthMm: number;
  heightMm: number;
};

/** Runs in the page after the labels were fitted. */
const INSPECT = `(() => {
  const PX_PER_MM = 96 / 25.4;
  const T = 0.75; // px tolerance (anti-aliasing / border rounding)
  const out = (r, b) => r.left < b.left - T || r.right > b.right + T || r.top < b.top - T || r.bottom > b.bottom + T;
  const describe = (node) => {
    const el = node.nodeType === 3 ? node.parentElement : node;
    const t = (node.textContent || el.getAttribute('alt') || el.tagName).replace(/\\s+/g, ' ').trim();
    return t.slice(0, 40);
  };
  return [...document.querySelectorAll('.waybill')].map((w) => {
    const box = w.getBoundingClientRect();
    // Every box between a node and the label that hides what overflows it.
    const clippers = (el) => {
      const list = [];
      for (let p = el; p && p !== w.parentElement; p = p.parentElement) {
        const cs = getComputedStyle(p);
        if (/(hidden|clip)/.test(cs.overflowX + cs.overflowY)) list.push(p.getBoundingClientRect());
      }
      return list;
    };
    const clipped = [];
    const walker = document.createTreeWalker(w, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.textContent.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      const bounds = [box, ...clippers(n.parentElement)];
      if ([...range.getClientRects()].some((r) => r.width > 0 && bounds.some((b) => out(r, b)))) clipped.push(describe(n));
    }
    for (const img of w.querySelectorAll('img, svg')) {
      const r = img.getBoundingClientRect();
      if (r.width > 0 && [box, ...clippers(img.parentElement)].some((b) => out(r, b))) clipped.push(describe(img));
    }
    // No image sticks out of the framed box it sits in (the QR ran over its card's border): the
    // nearest ancestor with a border on every side is its frame. Text is covered by the clip check.
    const frameOf = (el) => {
      for (let p = el; p && p !== w; p = p.parentElement) {
        const cs = getComputedStyle(p);
        if (['Top', 'Right', 'Bottom', 'Left'].every((side) => parseFloat(cs['border' + side + 'Width']) > 0 && cs['border' + side + 'Style'] !== 'none')) {
          const r = p.getBoundingClientRect();
          return { left: r.left + parseFloat(cs.borderLeftWidth), right: r.right - parseFloat(cs.borderRightWidth), top: r.top + parseFloat(cs.borderTopWidth), bottom: r.bottom - parseFloat(cs.borderBottomWidth) };
        }
      }
      return null;
    };
    const outOfFrame = [];
    for (const el of w.querySelectorAll('img')) {
      const f = frameOf(el.parentElement);
      if (f && out(el.getBoundingClientRect(), f)) outOfFrame.push(describe(el));
    }
    // Table headers and numbers (row #, quantity) must each stay on one line.
    const brokenHeaders = [...w.querySelectorAll('th, tr.item-row td:first-child, tr.item-row td:last-child')].filter((th) => {
      const range = document.createRange();
      range.selectNodeContents(th);
      return new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size > 1;
    }).map((th) => th.textContent.trim());
    // The COD amount and its currency (two sizes of text) share one line.
    for (const cell of w.querySelectorAll('[data-cod]')) {
      const spans = [...cell.children].map((s) => s.getBoundingClientRect());
      const parts = [...cell.children].flatMap((s) => [...s.getClientRects()]);
      if (parts.length > spans.length || Math.max(...spans.map((r) => r.top)) >= Math.min(...spans.map((r) => r.bottom))) brokenHeaders.push(describe(cell));
    }
    const qrs = [...w.querySelectorAll('.qr-slot img')].map((i) => i.getBoundingClientRect().height / PX_PER_MM);
    const pageEl = w.querySelector('[data-page]');
    const orderEl = w.querySelector('.cont-order') || w;
    return {
      label: w.getAttribute('data-label') || '',
      order: orderEl === w ? w.getAttribute('data-order') || '' : orderEl.textContent.trim(),
      page: pageEl ? pageEl.textContent.trim() : '',
      rows: [...w.querySelectorAll('tr.item-row td:first-child')].map((td) => Number(td.textContent.trim())),
      zoomed: Boolean(w.style.zoom),
      qrMm: qrs.length ? Math.min(...qrs) : 0,
      clipped: [...new Set(clipped)],
      brokenHeaders,
      outOfFrame: [...new Set(outOfFrame)],
    };
  });
})()`;

async function main(): Promise<void> {
  const pdfService = new PdfService();
  const service = new OmsWaybillService({} as never, pdfService);
  const browser = await launchBrowser();
  const page: Page = await browser.newPage();
  const MM = 72 / 25.4;

  /** What must be printed in full for this label data. */
  const mustShow = (d: OmsWaybillData): string[] =>
    [
      ...(d.items ?? []).map((i) => i.name),
      ...(d.items ?? []).map((i) => i.sku),
      d.recipient.name,
      d.recipient.city,
      d.recipient.district ?? '',
      d.recipient.address ?? '',
      d.recipient.instructions ?? '',
      d.sender.hub ?? '',
      d.orderNumber,
    ].filter(Boolean) as string[];

  async function inspect(html: string, data: OmsWaybillData[], withPdf = true): Promise<CaseReport> {
    let pages = -1;
    let widthMm = 100;
    let heightMm = 150;
    if (withPdf) {
      const pdf = await pdfService.renderHtml(html, {
        width: '100mm',
        height: '150mm',
        margin: { top: '0', bottom: '0', left: '0', right: '0' },
        preferCSSPageSize: true,
      });
      const doc = await PDFDocument.load(pdf);
      const size = doc.getPage(0).getSize();
      pages = doc.getPageCount();
      widthMm = size.width / MM;
      heightMm = size.height / MM;
    }
    // The same document in a plain browser page, fitted the way the PDF service fits it.
    await page.setContent(html, { waitUntil: 'load' });
    await page.evaluate('document.fonts.ready');
    await page.evaluate('window.__beforePrint && window.__beforePrint()');
    const labels = (await page.evaluate(INSPECT)) as LabelReport[];
    const bodyText = ((await page.evaluate('document.body.innerText')) as string).replace(/\s+/g, ' ');
    const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
    const missing = data.flatMap(mustShow).filter((s) => !bodyText.includes(norm(s)));
    return { pages, labels, text: bodyText.slice(0, 4000), missing, widthMm, heightMm };
  }

  const single = async (d: OmsWaybillData, withPdf = true) => { if (process.env.PROBE_TRACE) process.stderr.write(`case ${d.orderNumber} items=${d.items.length} notes=${(d.recipient.instructions ?? "").length}
`); return inspect(await service.labelHtml(d), [d], withPdf); };

  try {
    const long = withRecipient(fixture(3), { address: LONG_ADDRESS });
    const longNotes = withRecipient(fixture(6), { address: LONG_ADDRESS, instructions: 'ملاحظة طويلة جداً '.repeat(30) });
    const prodMax = PROD_MAX_CASE();
    const bulkData = [withOrder(long, 'OMS-B-1'), withOrder(SCREENSHOT_CASE(), 'OMS-B-2'), withOrder(fixture(24), 'OMS-B-3'), withOrder(prodMax, 'OMS-B-4')];

    const report: Record<string, CaseReport> = {
      one: await single(fixture(1)),
      dual: await single({ ...fixture(1), carrierTrackingNumber: 'AWB-998877', isCarrierAwbFromApi: true, shippingMethod: 'carrier' }),
      awaitingCarrier: await single({ ...fixture(2), shippingMethod: 'carrier' }),
      two: await single(fixture(2)),
      three: await single(fixture(3)),
      screenshot: await single(SCREENSHOT_CASE()),
      many: await single(fixture(24)),
      long: await single(long),
      longNotes: await single(longNotes),
      part: await single({ ...long, partIndex: 2, partTotal: 3, partBarcode: 'BABEL-P2', mainAwb: 'BABEL-MAIN' }),
      // Every field at its production maximum at once.
      prodMax: await single(prodMax),
      // A product name / SKU / name without spaces must wrap inside its cell, never widen the label.
      noSpaces: await single(
        fixture(3, {
          recipient: { ...fixture(1).recipient, name: 'ع'.repeat(60), address: 'x'.repeat(300) },
          items: [
            { id: 'w1', name: 'ب'.repeat(PROD_MAX.productWord), sku: 'S'.repeat(PROD_MAX.sku), quantity: 1, price: 1 },
            { id: 'w2', name: 'W'.repeat(PROD_MAX.productWord), sku: '1234567890123456789', quantity: 1, price: 1 },
            { id: 'w3', name: 'عادي', sku: 'OK', quantity: 1, price: 1 },
          ],
        } as never),
      ),
      // An all-English order (store integrations send Latin text).
      latin: await single(
        fixture(3, {
          recipient: { name: 'Johnathan Alexander Montgomery-Smith', phone: '+963944123456', city: 'Damascus', district: 'Mazzeh', address: 'Building 12, Street 5, Apartment 3, near the Grand Mosque, second floor, ring twice', instructions: 'Call one hour before arrival, leave with the doorman if nobody answers' },
          items: [
            { id: 'l1', name: 'Classic trousers black 3XL', sku: 'BKB3XL', quantity: 2, price: 1 },
            { id: 'l2', name: 'Classic trousers grey 3XL', sku: 'BKR3XL', quantity: 1, price: 1 },
            { id: 'l3', name: 'Leather belt', sku: 'BELT-01', quantity: 1, price: 1 },
          ],
        } as never),
      ),
      // Optional fields empty, no products: still one clean label.
      empty: await single(
        fixture(0, {
          recipient: { name: 'علي', phone: '', city: 'دمشق' },
          sender: { name: 'Store' },
        } as never),
      ),
      // Text that looks like HTML is printed as text.
      markup: await single(
        fixture(2, {
          recipient: { ...fixture(1).recipient, name: '<b>Ali</b> & "Sons"', address: '</div></section><h1>x</h1>' },
          items: [
            { id: 'h1', name: '<img src=x onerror=alert(1)>', sku: '<td>', quantity: 1, price: 1 },
            { id: 'h2', name: 'T-shirt "L" & cap', sku: 'A&B', quantity: 1, price: 1 },
          ],
        } as never),
      ),
      // Large quantities and amounts.
      bigNumbers: await single(
        fixture(6, {
          // Ten times the largest real quantity on one line.
          items: Array.from({ length: 6 }, (_, i) => ({ id: `q${i}`, name: `منتج ${i + 1}`, sku: `Q-${i + 1}`, quantity: i === 0 ? PROD_MAX.quantity * 10 : PROD_MAX.quantity, price: 1 })),
          totalQuantity: 15 * PROD_MAX.quantity,
          financials: { codAmount: 1_234_567.89, currency: 'SYP', shippingFee: 25_000, paymentMethod: 'COD', total: 1_234_567.89 },
        } as never),
      ),
      // D-168: the largest lira COD with the full currency name, beside a fee the recipient pays.
      lira: await single(fixture(2, { financials: LIRA_MAX } as never)),
      liraProdMax: await single({ ...prodMax, financials: LIRA_MAX } as never),
      // One product, the longest street and notes: the notes move, the product stays on label 1.
      notesOnly: await single(withRecipient(fixture(1), { address: LONG_ADDRESS, instructions: text('يرجى الاتصال قبل الوصول بساعة ', PROD_MAX.notes) })),
      // Nothing real is this large: the last resort (scale the label down) keeps it whole.
      absurd: await single(withRecipient(fixture(2), { address: LONG_ADDRESS, instructions: 'ملاحظة '.repeat(900) })),
      bulk: await inspect(await service.combinedHtmlFor(bulkData), bulkData),
    };
    // The real worst orders, each with 1 and with 6 products.
    const real: Record<string, CaseReport> = {};
    for (const [i, lengths] of REAL_TOP.entries()) {
      real[`r${i + 1}`] = await single(realOrder(i, lengths), false);
      real[`r${i + 1}x6`] = await single(realOrder(i, [...lengths.slice(0, 6), 6, lengths[7]]), false);
    }
    // 1..30 products, short address: labels only grow with products, rows never lost or repeated.
    const sweep: Record<string, CaseReport> = {};
    for (let n = 1; n <= 30; n++) sweep[n] = await single(fixture(n), false);
    for (const r of [...Object.values(report), ...Object.values(real), ...Object.values(sweep)]) r.text = r.text.slice(0, 4000);
    process.stdout.write(`WAYBILL_LAYOUT_JSON ${JSON.stringify({ report, real, sweep })}\n`);
  } finally {
    await browser.close();
    await pdfService.onModuleDestroy();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

/**
 * Local benchmark (not a jest spec): old way (one Chromium print per label + pdf-lib merge) against
 * the new one-document way, with the real label template and fake data. No database.
 *   NODE_OPTIONS=--max-old-space-size=4096 node -r ts-node/register/transpile-only \
 *     src/modules/oms/oms-waybill-bench.probe.ts 25 100
 */
import { PDFDocument } from 'pdf-lib';

import { PdfService } from '../../pdf/pdf.service';
import type { OmsWaybillData } from './oms-order.types';
import { OmsWaybillService } from './oms-waybill.service';

function fake(i: number): OmsWaybillData {
  const items = Array.from({ length: (i % 3) + 1 }, (_, k) => ({
    id: `l${i}-${k}`,
    name: `منتج تجريبي ${k + 1}`,
    sku: `SKU-${i}-${k}`,
    quantity: 1 + k,
    price: 10,
  }));
  const carrier = i % 2 === 0;
  return {
    orderId: `o${i}`,
    orderNumber: `OMS-BENCH-${String(i).padStart(5, '0')}`,
    internalWaybillNumber: `OMS-BENCH-${String(i).padStart(5, '0')}`,
    carrier: carrier ? 'Karam' : 'إمداد اكسبرس (داخلي)',
    carrierTrackingNumber: carrier ? `AWB-${100000 + i}` : undefined,
    isCarrierAwbFromApi: carrier,
    shippingMethod: carrier ? 'carrier' : 'manual',
    waybill: { printable: true, reason: null },
    createdAt: '2026-12-01T00:00:00.000Z',
    qrCodeData: `OMS-BENCH-${i}`,
    company: { id: 'c1', name: 'شركة تجريبية' },
    recipient: { name: 'محمد الحريري', phone: '+963931655392', city: 'دمشق', district: 'المزة', address: 'شارع الجلاء بناء 3 طابق 2' },
    sender: { name: 'شركة تجريبية', hub: 'مستودع إمداد — حلب' },
    financials: { codAmount: 85, currency: 'USD', shippingFee: 0, paymentMethod: 'COD', total: 85 },
    items,
    totalQuantity: items.length,
  } as OmsWaybillData;
}

const opts = { width: '100mm', height: '150mm', margin: { top: '0', bottom: '0', left: '0', right: '0' }, preferCSSPageSize: true };

/** Pixel check: each label rendered alone (old document) must equal its section in the combined one. */
async function compare(svc: OmsWaybillService): Promise<void> {
  const importPuppeteer = new Function('return import("puppeteer")') as () => Promise<{ default: any }>;
  const browser = await (await importPuppeteer()).default.launch({ headless: true, args: ['--no-sandbox'] });
  const long = `حي الشيخ سعد، ${'شارع الجلاء بناء رقم ٣ '.repeat(22)}${'ب'.repeat(200)}`;
  const cases: OmsWaybillData[] = [
    fake(1), fake(0), fake(2),
    { ...fake(2), items: fake(2).items.concat(fake(1).items, fake(0).items, fake(2).items, fake(1).items, fake(0).items, fake(2).items, fake(1).items, fake(0).items, fake(2).items, fake(1).items, fake(0).items, fake(2).items, fake(1).items, fake(0).items, fake(2).items, fake(1).items, fake(0).items, fake(2).items, fake(1).items, fake(0).items) },
    { ...fake(3), recipient: { ...fake(3).recipient, address: long } },
    { ...fake(4), partIndex: 2, partTotal: 3, partBarcode: 'BABEL-P2', mainAwb: 'BABEL-MAIN' } as OmsWaybillData,
  ];
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 900, height: 700 });
    const shot = async (html: string, index: number) => {
      await page.setContent(html, { waitUntil: 'load' });
      await page.evaluate('document.fonts.ready');
      const handles = await page.$$('.waybill');
      return Buffer.from(await handles[index].screenshot());
    };
    const labels = [];
    for (const d of cases) labels.push(await (svc as any).labelBody(d, true));
    const combined = svc.combinedLabelsHtml(labels);
    for (let i = 0; i < cases.length; i++) {
      const a = await shot(await svc.labelHtml(cases[i]), 0);
      const b = await shot(combined, i);
      if (process.env.SAVE) { require('node:fs').writeFileSync(`${process.env.SAVE}/old-${i}.png`, a); require('node:fs').writeFileSync(`${process.env.SAVE}/new-${i}.png`, b); }
      console.log(`compare case ${i}: ${a.equals(b) ? 'IDENTICAL' : 'DIFFERENT'} (${a.length} / ${b.length} bytes)`);
    }
  } finally {
    await browser.close();
  }
}

async function main(): Promise<void> {
  if (process.env.COMPARE) {
    await compare(new OmsWaybillService({} as never, new PdfService()));
    return;
  }
  const sizes = process.argv.slice(2).map(Number).filter(Boolean);
  const pdf = new PdfService();
  const svc = new OmsWaybillService({} as never, pdf);
  await pdf.renderHtml('<html><body>warm</body></html>', opts); // start Chromium once
  for (const n of sizes) {
    const data = Array.from({ length: n }, (_, i) => fake(i));

    let t = Date.now();
    const merged = await PDFDocument.create();
    for (const d of data) {
      const buf = await pdf.renderHtml(await svc.labelHtml(d), opts);
      const src = await PDFDocument.load(buf);
      for (const p of await merged.copyPages(src, src.getPageIndices())) merged.addPage(p);
    }
    const oldBytes = (await merged.save()).length;
    const oldMs = Date.now() - t;

    t = Date.now();
    const labels = [];
    for (const d of data) labels.push(await (svc as any).labelBody(d, true));
    const buf = await pdf.renderHtml(svc.combinedLabelsHtml(labels), opts);
    const newMs = Date.now() - t;
    const doc = await PDFDocument.load(buf);
    const { width, height } = doc.getPage(0).getSize();
    console.log(
      JSON.stringify({
        labels: n,
        oldMs,
        oldMB: +(oldBytes / 1e6).toFixed(2),
        newMs,
        newMB: +(buf.length / 1e6).toFixed(2),
        newPages: doc.getPageCount(),
        pageMm: [+(width / 2.8346).toFixed(1), +(height / 2.8346).toFixed(1)],
      }),
    );
  }
  await pdf.onModuleDestroy();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { waybillDistrictText, waybillNotesText } from './oms-waybill-address';
import type { OmsWaybillData } from './oms-order.types';
import { OmsWaybillService } from './oms-waybill.service';


function fixture(productCount: number): OmsWaybillData {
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
      address: 'خان أرنبة',
    },
    sender: { name: 'Mr jad', hub: 'مستودع إمداد المركزي — دمشق' },
    financials: { codAmount: 85, currency: 'USD', shippingFee: 0, paymentMethod: 'COD', total: 85 },
    items: Array.from({ length: productCount }, (_, index) => ({
      id: `line-${index + 1}`,
      name: `منتج تجريبي ${index + 1}`,
      sku: `SKU-${index + 1}`,
      quantity: 1,
      price: 10,
    })),
    totalQuantity: productCount,
  };
}

type Label = { label: string; order: string; page: string; rows: number[]; zoomed: boolean; qrMm: number; clipped: string[]; brokenHeaders: string[]; outOfFrame: string[] };
type Case = { pages: number; labels: Label[]; text: string; missing: string[]; widthMm: number; heightMm: number };

/** The rules every printed label document must keep, whatever its content. */
function expectSound(name: string, c: Case, productCountByOrder: Record<string, number>) {
  // Nothing is cut: every glyph and image lies inside its label and inside any box that hides overflow.
  for (const l of c.labels) expect({ name, page: l.page, clipped: l.clipped }).toEqual({ name, page: l.page, clipped: [] });
  // Nothing sticks out of its card / cell (the QR used to run over its card's bottom border).
  for (const l of c.labels) expect({ name, page: l.page, outOfFrame: l.outOfFrame }).toEqual({ name, page: l.page, outOfFrame: [] });
  // Column headers (#, المنتج, الرمز, الكمية) and numbers (row #, quantity) are never broken onto two lines.
  for (const l of c.labels) expect({ name, page: l.page, brokenHeaders: l.brokenHeaders }).toEqual({ name, page: l.page, brokenHeaders: [] });
  // Nothing is dropped: names, SKUs, address, notes, sender address, order number are all printed.
  expect({ name, missing: c.missing }).toEqual({ name, missing: [] });
  // One PDF page per label, each exactly 100 × 150 mm.
  if (c.pages >= 0) {
    expect({ name, pages: c.pages }).toEqual({ name, pages: c.labels.length });
    expect(Math.abs(c.widthMm - 100)).toBeLessThan(1);
    expect(Math.abs(c.heightMm - 150)).toBeLessThan(1);
  }
  const groups = new Map<string, Label[]>();
  for (const l of c.labels) groups.set(l.label, [...(groups.get(l.label) ?? []), l]);
  for (const [group, labels] of groups) {
    // Every product row exactly once, in order, across the labels of its order.
    const order = group.split('#')[0];
    const rows = labels.flatMap((l) => l.rows);
    expect({ name, group, rows }).toEqual({ name, group, rows: Array.from({ length: productCountByOrder[order] ?? rows.length }, (_, i) => i + 1) });
    // A continuation label shows its own order number; the labels of an order are numbered k/n.
    for (const l of labels) expect({ name, order: l.order }).toEqual({ name, order });
    const pages = labels.map((l) => l.page);
    expect({ name, group, pages }).toEqual({ name, group, pages: labels.length > 1 ? labels.map((_, k) => `${k + 1}/${labels.length}`) : [''] });
    // The main label keeps a QR big enough to scan (≥ 14 mm: the smallest is a carrier part label,
    // whose card also carries the AWB line; our codes are short, ~0.6 mm per QR module at 14 mm).
    expect(labels[0].qrMm).toBeGreaterThanOrEqual(14);
  }
}

describe('shipping waybill label layout', () => {
  const service = new OmsWaybillService({} as never, { logo: '' } as never);

  it('the label template never clips: no line clamp, every block keeps its height, long words wrap, the label fits itself before printing', async () => {
    const html = await service.labelHtml(fixture(1));
    expect(html).not.toMatch(/line-clamp/);
    expect(html).toMatch(/\.waybill > \* \{ flex-shrink: 0; \}/);
    expect(html).toMatch(/\.waybill \{ overflow-wrap: anywhere; \}/);
    expect(html).toMatch(/table\.items-table \{ table-layout: fixed; \}/);
    expect(html).toContain('window.__beforePrint');
    expect(html).toContain('max-height: 24mm');
    expect(html).not.toMatch(/\.qr-slot img \{ width: \d/);
  });

  // Store integrations copy the whole address into city, district, address line and notes (all 429
  // long-city orders in production). Each text is printed once; anything that differs is kept.
  it('the same address text is printed once: district inside the city and notes that only repeat it are left out', () => {
    const full = 'حمص مركز حمص الارمن تقاطع زيدل مول';
    expect(waybillDistrictText({ city: full, district: full })).toBe('');
    expect(waybillDistrictText({ city: full, district: 'الارمن' })).toBe('');
    expect(waybillDistrictText({ city: 'حمص', district: 'مركز حمص' })).toBe('مركز حمص');
    expect(waybillDistrictText({ city: 'حمص', district: '' })).toBe('');
    expect(waybillNotesText({ city: full, district: full, addressLine1: full, notes: full })).toBe('');
    expect(waybillNotesText({ city: 'حمص', addressLine1: 'الارمن', notes: '  الارمن ' })).toBe('');
    expect(waybillNotesText({ city: full, notes: `${full} وزن 80ك` })).toBe(`${full} وزن 80ك`);
    expect(waybillNotesText({ city: 'حمص', deliveryInstructions: 'اتصل قبل الوصول', notes: 'حمص' })).toBe('اتصل قبل الوصول');
    expect(waybillNotesText({ city: 'حمص', notes: 'اتصل قبل الوصول' })).toBe('اتصل قبل الوصول');
  });

  // Owner 2026-12-13: a production label cut the sender address and the recipient's 3rd line and
  // dropped the 4th product. Nothing may be clipped or dropped, whatever the content.
  it('real Chromium labels: production extremes, risky shapes and a 1–30 product sweep all print whole', async () => {
    const backendRoot = join(__dirname, '../../..');
    const probe = spawnSync(
      process.execPath,
      ['-r', 'ts-node/register/transpile-only', join(backendRoot, 'src/modules/oms/oms-waybill-layout.probe.ts')],
      { cwd: backendRoot, encoding: 'utf8', timeout: 400_000 },
    );
    if (probe.status !== 0) throw new Error(probe.stderr || probe.stdout || String(probe.error));
    const line = probe.stdout.split(/\r?\n/).find((entry) => entry.startsWith('WAYBILL_LAYOUT_JSON '));
    expect(line).toBeTruthy();
    const { report: r, real, sweep } = JSON.parse(line!.slice('WAYBILL_LAYOUT_JSON '.length)) as Record<string, Record<string, Case>>;

    const counts: Record<string, Record<string, number>> = {
      one: { 'OMS-2026-03301': 1 }, dual: { 'OMS-2026-03301': 1 }, awaitingCarrier: { 'OMS-2026-03301': 2 },
      two: { 'OMS-2026-03301': 2 }, three: { 'OMS-2026-03301': 3 }, screenshot: { 'OMS-2026-03301': 4 },
      many: { 'OMS-2026-03301': 24 }, long: { 'OMS-2026-03301': 3 }, longNotes: { 'OMS-2026-03301': 6 },
      part: { 'OMS-2026-03301': 3 }, prodMax: { 'OMS-2026-03301': 5 }, noSpaces: { 'OMS-2026-03301': 3 },
      latin: { 'OMS-2026-03301': 3 }, empty: { 'OMS-2026-03301': 0 }, markup: { 'OMS-2026-03301': 2 },
      bigNumbers: { 'OMS-2026-03301': 6 }, notesOnly: { 'OMS-2026-03301': 1 }, absurd: { 'OMS-2026-03301': 2 },
      lira: { 'OMS-2026-03301': 2 }, liraProdMax: { 'OMS-2026-03301': 5 },
      bulk: { 'OMS-B-1': 3, 'OMS-B-2': 4, 'OMS-B-3': 24, 'OMS-B-4': 5 },
    };
    for (const [name, c] of Object.entries(r)) expectSound(name, c, counts[name]);
    for (const [name, c] of Object.entries(real)) expectSound(name, c, {});
    for (const [n, c] of Object.entries(sweep)) expectSound(`sweep ${n}`, c, { 'OMS-2026-03301': Number(n) });

    // Everyday labels stay one page with the full-size QR; the production screenshot order is one label.
    for (const name of ['one', 'dual', 'awaitingCarrier', 'two', 'three', 'screenshot', 'long', 'latin', 'empty', 'markup', 'bigNumbers', 'lira']) {
      expect({ name, labels: r[name].labels.length }).toEqual({ name, labels: 1 });
    }
    expect(r.one.labels[0].qrMm).toBeGreaterThan(22);
    for (const marker of ['محمد الحريري', 'Mr jad', 'USD', 'منتج تجريبي 1', 'توقيع المستلم', 'EMD-OMS-2026-03301']) expect(r.one.text).toContain(marker);
    // D-168: the largest lira COD is printed whole, on one line (data-cod is in the one-line check).
    expect(r.lira.text).toContain('99,999,999 ليرة سورية جديدة');
    // Markup in a name is printed as text, not run.
    expect(r.markup.text).toContain('<img src=x onerror=alert(1)>');
    // Continuation: numbered, says so on the first label, and products that fit stay on label 1.
    expect(r.many.text).toMatch(/تابع/);
    expect(r.many.text).toMatch(/\+\d+ في البوليصة التالية/);
    expect(r.notesOnly.labels[0].rows).toEqual([1]);
    expect(r.notesOnly.text).toMatch(/الملاحظات في البوليصة التالية/);
    // Scaling the label down is the last resort: never for a real order, only for content that does not exist.
    const zoomed = [
      ...Object.entries(r).flatMap(([name, c]) => (c.labels.some((l) => l.zoomed) ? [name] : [])),
      ...Object.entries(real).flatMap(([name, c]) => (c.labels.some((l) => l.zoomed) ? [name] : [])),
      ...Object.entries(sweep).flatMap(([name, c]) => (c.labels.some((l) => l.zoomed) ? [`sweep ${name}`] : [])),
    ];
    expect(zoomed.filter((name) => !['prodMax', 'liraProdMax', 'absurd', 'bulk'].includes(name))).toEqual([]);
    // The real worst production orders fit on at most 2 labels.
    for (const [name, c] of Object.entries(real)) expect({ name, labels: Math.min(c.labels.length, 3) }).toEqual({ name, labels: Math.min(c.labels.length, 2) });
    // More products never means fewer labels, and up to 8 products fit on one label.
    const sizes = Object.keys(sweep).map(Number).sort((a, b) => a - b).map((n) => sweep[n].labels.length);
    for (let i = 1; i < sizes.length; i++) expect(sizes[i]).toBeGreaterThanOrEqual(sizes[i - 1]);
    expect(sizes.slice(0, 8)).toEqual(Array(8).fill(1));
  }, 420_000);
});

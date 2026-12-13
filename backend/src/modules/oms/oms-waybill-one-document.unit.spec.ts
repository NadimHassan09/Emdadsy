import { PDFDocument } from 'pdf-lib';

import type { AuthPrincipal } from '../../common/auth/current-user.types';
import { OmsWaybillService } from './oms-waybill.service';
import { mapWithConcurrency, OmsInstructionPdfService, ZIP_RENDER_CONCURRENCY } from './oms-instruction-pdf.service';

// Only the instruction-sheet HTML builder is replaced (the ZIP test needs no real sheets);
// everything else, including the waybill's font and escaping helpers, stays real.
jest.mock('./oms-instruction-sheet', () => ({
  ...jest.requireActual('./oms-instruction-sheet'),
  renderInstructionSheetsHtml: (sheets: Array<{ orderNumber: string }>) => `<html>${sheets[0].orderNumber}</html>`,
}));

/**
 * Bulk waybills are ONE HTML document and ONE Chromium print (200 labels per chunk), and the
 * orders are read with ONE query. The rules about who prints, in which order and why an order is
 * skipped are the ones in m2-07-bulk-waybills.unit.spec.ts, checked again here on the new loader.
 */
jest.setTimeout(60_000);

const user = {
  id: 'user-1',
  companyId: 'comp-1',
  role: 'wh_operator',
  tenantScope: 'restricted',
  authorizedCompanyIds: ['comp-1'],
} as AuthPrincipal;

const LOGO = 'data:image/png;base64,QUJDREVGRw==';

function shipment(over: Record<string, unknown> = {}) {
  return {
    id: 'sh-1',
    status: 'created',
    supersededAt: null,
    providerCode: 'SILA_SY',
    trackingNumber: 'AWB-222',
    externalAwb: null,
    rawResultMeta: {},
    createdAt: new Date('2026-11-29T10:00:00Z'),
    ...over,
  };
}

function order(id: string, over: Record<string, unknown> = {}) {
  const { outboundOrder, ...rest } = over as { outboundOrder?: Record<string, unknown> };
  return {
    id,
    orderNumber: id.toUpperCase(),
    companyId: 'comp-1',
    status: 'ready_to_ship',
    shippingMethod: 'manual',
    outboundOrderId: `ob-${id}`,
    carrier: null,
    trackingNumber: null,
    shippingProviderCode: null,
    shippingServiceId: null,
    createdAt: new Date('2026-11-20T00:00:00Z'),
    recipientName: 'علي',
    recipientPhone: '0999',
    city: 'دمشق',
    district: 'المزة',
    addressLine1: 'حي',
    addressLine2: 'شارع',
    destinationAddress: '',
    deliveryInstructions: '',
    notes: '',
    codAmount: 0,
    currency: 'USD',
    shippingFee: 0,
    paymentMethod: 'COD',
    subtotal: 10,
    company: { id: 'comp-1', name: 'Co', tradeName: 'Co', logoUrl: null, contactPhone: '' },
    lines: [],
    ...rest,
    outboundOrder: { id: `ob-${id}`, status: 'ready_to_ship', shippingMethod: null, carrier: null, carrierShipments: [], ...outboundOrder },
  };
}

const sections = (html: string) => (html.match(/<section class="label /g) ?? []).length;

async function pdfWithPages(pages: number): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < Math.max(pages, 1); i++) doc.addPage([283, 425]);
  return Buffer.from(await doc.save());
}

function build(orders: Array<ReturnType<typeof order>>) {
  const byId = new Map(orders.map((o) => [o.id, o]));
  const prisma = {
    omsOrder: {
      findMany: jest.fn(async ({ where }: { where: { id: { in: string[] }; companyId?: string } }) =>
        // The database returns rows in any order; shuffle to prove the service keeps the request order.
        where.id.in
          .map((id) => byId.get(id))
          .filter((o) => o && (!where.companyId || o.companyId === where.companyId))
          .reverse(),
      ),
      findFirst: jest.fn(),
    },
    carrierShipment: { findFirst: jest.fn() },
    shippingOriginAddress: { findUnique: jest.fn().mockResolvedValue({ street: 'Hub St', district: '', city: 'Aleppo' }) },
  };
  const pdf = {
    logo: LOGO,
    renderHtml: jest.fn(async (html: string) => pdfWithPages(sections(html))),
  };
  return { service: new OmsWaybillService(prisma as never, pdf as never), prisma, pdf };
}

/** A fast stand-in for the real label body, so large selections do not spend time on QR codes. */
function fastBodies(service: OmsWaybillService) {
  return jest
    .spyOn(service as never as { labelBody: (d: unknown, s: boolean) => Promise<unknown> }, 'labelBody')
    .mockImplementation(async (d: unknown) => ({
      body: `<div class="waybill">${(d as { orderNumber: string }).orderNumber}</div>`,
      singleSku: true,
    }));
}

describe('combined waybill document', () => {
  it('has one style block, one Cairo @font-face and the logo once for N labels', async () => {
    const { service } = build([]);
    const labels = [];
    for (let i = 0; i < 5; i++) {
      labels.push({ body: `<div class="waybill">L${i}</div>`, singleSku: i % 2 === 0 });
    }
    const html = service.combinedLabelsHtml(labels);
    expect(html.match(/<style>/g)).toHaveLength(1);
    expect((html.match(/@font-face/g) ?? []).length).toBeLessThanOrEqual(1);
    expect(html.split(LOGO)).toHaveLength(2); // the data URI appears exactly once
    expect(html).toContain('@page { size: 100mm 150mm; margin: 0; }');
  });

  it('wraps each label in a 100 x 150 mm section that breaks after itself, except the last', async () => {
    const { service } = build([]);
    const html = service.combinedLabelsHtml([
      { body: '<div class="waybill">A</div>', singleSku: true },
      { body: '<div class="waybill">B</div>', singleSku: false },
      { body: '<div class="waybill">C</div>', singleSku: true },
    ]);
    expect(sections(html)).toBe(3);
    expect(html).toMatch(/\.label \{[^}]*width: 100mm; height: 150mm; overflow: hidden;[^}]*break-after: page/s);
    expect(html).toMatch(/\.label:last-child \{ break-after: auto;/);
    // The 150mm cap is on the label, not on the whole document.
    expect(html).not.toMatch(/html, body \{[^}]*height: 150mm/s);
    expect(html).toContain('<section class="label lbl-one">');
    expect(html).toContain('<section class="label lbl-many">');
  });

  it('a single label is the same document as the bulk print with one label in it (owner 2026-12-13: one fitting rule)', async () => {
    const { service } = build([]);
    const html = await service.labelHtml({
      orderId: 'o', orderNumber: 'O-1', internalWaybillNumber: 'O-1', carrier: 'c', isCarrierAwbFromApi: false,
      shippingMethod: 'manual', waybill: { printable: true, reason: null }, createdAt: '2026-12-01T00:00:00.000Z',
      qrCodeData: 'O-1', company: { id: 'c', name: 'Co' },
      recipient: { name: 'a', phone: '1', city: 'd', address: 'x' }, sender: { name: 'Co', hub: 'h' },
      financials: { codAmount: 0, currency: 'USD', shippingFee: 0, paymentMethod: 'COD', total: 0 },
      items: [], totalQuantity: 0,
    } as never);
    expect(html).toContain('<div class="waybill" data-order="O-1" data-label="O-1">');
    expect(html).toMatch(/\.label \{[^}]*height: 150mm/s);
    expect(sections(html)).toBe(1);
    expect(html).toContain('window.__beforePrint');
  });
});

describe('bulk waybill PDF: one render', () => {
  it('prints N <= 200 labels with ONE renderHtml call and one section per label', async () => {
    const orders = Array.from({ length: 40 }, (_, i) => order(`o${i}`));
    const { service, pdf } = build(orders);
    const result = await service.generateCombinedWaybillPdf(orders.map((o) => o.id), user);
    expect(pdf.renderHtml).toHaveBeenCalledTimes(1);
    const html = pdf.renderHtml.mock.calls[0][0] as string;
    expect(sections(html)).toBe(40);
    expect(html.match(/<style>/g)).toHaveLength(1);
    expect((await PDFDocument.load(result.buffer)).getPageCount()).toBe(40);
    expect(result.count).toBe(40);
  });

  it('prints exactly 200 labels in one chunk and 201 in two', async () => {
    const orders = Array.from({ length: 201 }, (_, i) => order(`o${i}`));
    const { service, pdf } = build(orders);
    fastBodies(service);
    await service.generateCombinedWaybillPdf(orders.slice(0, 200).map((o) => o.id), user);
    expect(pdf.renderHtml).toHaveBeenCalledTimes(1);
    pdf.renderHtml.mockClear();
    const result = await service.generateCombinedWaybillPdf(orders.map((o) => o.id), user);
    expect(pdf.renderHtml).toHaveBeenCalledTimes(2);
    expect(sections(pdf.renderHtml.mock.calls[0][0] as string)).toBe(200);
    expect(sections(pdf.renderHtml.mock.calls[1][0] as string)).toBe(1);
    expect((await PDFDocument.load(result.buffer)).getPageCount()).toBe(201);
  });

  it('prints ceil(N/200) chunks for a large selection and joins them in order', async () => {
    const orders = Array.from({ length: 450 }, (_, i) => order(`o${String(i).padStart(3, '0')}`));
    const { service, pdf } = build(orders);
    fastBodies(service);
    const result = await service.generateCombinedWaybillPdf(orders.map((o) => o.id), user);
    expect(pdf.renderHtml).toHaveBeenCalledTimes(3);
    expect(result.count).toBe(450);
    expect((await PDFDocument.load(result.buffer)).getPageCount()).toBe(450);
    expect(result.printedOrderNumbers[0]).toBe('O000');
    expect(result.printedOrderNumbers[449]).toBe('O449');
  });

  it('gives a Babel order one page per part: pages = printed labels + extra parts', async () => {
    const babel = order('b1', {
      shippingMethod: 'carrier',
      outboundOrder: {
        shippingMethod: 'carrier',
        carrierShipments: [
          shipment({
            providerCode: 'BABEL_EXPRESS',
            trackingNumber: '260302271039',
            rawResultMeta: { awb: '260302271039', partBarcodes: ['PB-1', 'PB-2', 'PB-3'] },
          }),
        ],
      },
    });
    const { service, pdf } = build([order('m1'), babel, order('m2')]);
    const result = await service.generateCombinedWaybillPdf(['m1', 'b1', 'm2'], user);
    expect(pdf.renderHtml).toHaveBeenCalledTimes(1);
    const html = pdf.renderHtml.mock.calls[0][0] as string;
    expect(sections(html)).toBe(5); // 1 + 3 parts + 1
    expect(result.count).toBe(3);
    expect((await PDFDocument.load(result.buffer)).getPageCount()).toBe(5);
    for (const part of ['طرد 1 من 3', 'طرد 2 من 3', 'طرد 3 من 3']) expect(html).toContain(part);
    expect(html.indexOf('PB-1')).toBeLessThan(html.indexOf('PB-2'));
    expect(html.indexOf('PB-2')).toBeLessThan(html.indexOf('PB-3'));
  });
});

describe('bulk waybill loader: one query', () => {
  const mixed = () => [
    order('m1'),
    order('c1', { shippingMethod: 'carrier', outboundOrder: { carrierShipments: [shipment()] } }),
    order('p1', { status: 'approved', outboundOrder: { status: 'pending' } }),
    order('c2', { shippingMethod: 'carrier', outboundOrder: { carrierShipments: [] } }),
    order('x1', { status: 'cancelled' }),
    order('m2', { status: 'delivered' }),
    order('other', { companyId: 'comp-2' }),
  ];

  it('reads N orders with one findMany and one origin read, no per-order queries', async () => {
    const { service, prisma } = build(mixed());
    await service.generateCombinedWaybillPdf(['m1', 'c1', 'm2'], user);
    expect(prisma.omsOrder.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.shippingOriginAddress.findUnique).toHaveBeenCalledTimes(1);
    expect(prisma.omsOrder.findFirst).not.toHaveBeenCalled();
    expect(prisma.carrierShipment.findFirst).not.toHaveBeenCalled();
    const args = prisma.omsOrder.findMany.mock.calls[0][0] as {
      where: { id: { in: string[] }; companyId: string };
      include: { outboundOrder: { include: { carrierShipments: { take: number; include: { provider: boolean } } } } };
    };
    expect(args.where.companyId).toBe('comp-1');
    expect(args.where.id.in).toEqual(['m1', 'c1', 'm2']);
    expect(args.include.outboundOrder.include.carrierShipments.take).toBe(1);
    expect(args.include.outboundOrder.include.carrierShipments.include.provider).toBe(true);
  });

  it('keeps the requested order, skips missing and foreign ids silently, reports ineligible ones', async () => {
    const { service, pdf } = build(mixed());
    const result = await service.generateCombinedWaybillPdf(
      ['m2', 'p1', 'c1', 'x1', 'ghost', 'c2', 'm1', 'other', 'm2'],
      user,
    );
    expect(result.printedOrderNumbers).toEqual(['M2', 'C1', 'M1']);
    expect(result.skipped).toEqual([
      { orderId: 'p1', orderNumber: 'P1', reason: 'not_ready_to_ship' },
      { orderId: 'x1', orderNumber: 'X1', reason: 'not_ready_to_ship' },
      { orderId: 'c2', orderNumber: 'C2', reason: 'awaiting_carrier_tracking' },
    ]);
    expect(JSON.stringify(result.skipped)).not.toMatch(/OTHER|GHOST/i);
    expect(result.requested).toBe(8); // duplicates counted once
    const html = pdf.renderHtml.mock.calls[0][0] as string;
    expect(html.indexOf('M2')).toBeLessThan(html.indexOf('AWB-222'));
    expect(html).toContain('AWB-222');
  });

  it('uses the origin address as the sender hub, like the single label', async () => {
    const { service, pdf } = build([order('m1')]);
    await service.generateCombinedWaybillPdf(['m1'], user);
    expect(pdf.renderHtml.mock.calls[0][0]).toContain('Hub St، Aleppo');
  });

  it('says nothing is printable when no order qualifies, without rendering', async () => {
    const { service, pdf } = build(mixed());
    await expect(service.generateCombinedWaybillPdf(['p1', 'c2'], user)).rejects.toThrow(/No shipping labels/);
    expect(pdf.renderHtml).not.toHaveBeenCalled();
  });
});

describe('bulk waybill cap: requested vs printed', () => {
  it('prints the first 500 and tells the app how many were asked for', async () => {
    const orders = Array.from({ length: 620 }, (_, i) => order(`o${String(i).padStart(3, '0')}`));
    const { service, prisma } = build(orders);
    fastBodies(service);
    const result = await service.generateCombinedWaybillPdf(orders.map((o) => o.id), user);
    expect(prisma.omsOrder.findMany.mock.calls[0][0].where.id.in).toHaveLength(500);
    expect(result.count).toBe(500);
    expect(result.requested).toBe(620);
    expect(result.limit).toBe(500);

    const headers: Record<string, string> = {};
    OmsWaybillService.labelPdfHeaders(result, (name, value) => (headers[name] = value));
    expect(headers['X-Waybills-Requested']).toBe('620');
    expect(headers['X-Waybills-Printed']).toBe('500');
    expect(headers['X-Waybills-Limit']).toBe('500');
    expect(headers['X-Label-Count']).toBe('500');
    expect(headers['Access-Control-Expose-Headers']).toMatch(/X-Waybills-Requested.*X-Waybills-Printed.*X-Waybills-Limit/);
    expect(headers['Access-Control-Expose-Headers']).toMatch(/X-Label-Count.*X-Label-Skipped/);
  });

  it('does not flag a cut when every requested order fits', async () => {
    const { service } = build([order('m1'), order('m2')]);
    const result = await service.generateCombinedWaybillPdf(['m1', 'm2'], user);
    expect(result.requested).toBe(2);
    expect(result.count).toBe(2);
  });
});

describe('instruction ZIP: at most 3 renders at once', () => {
  it('mapWithConcurrency keeps result order and never runs more than the limit', async () => {
    let running = 0;
    let peak = 0;
    const items = Array.from({ length: 12 }, (_, i) => i);
    const out = await mapWithConcurrency(items, 3, async (n) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 12 - n)); // later items finish first
      running--;
      return n * 2;
    });
    expect(out).toEqual(items.map((n) => n * 2));
    expect(peak).toBe(3);
  });

  it('mapWithConcurrency stops starting work after a failure and rethrows it', async () => {
    const started: number[] = [];
    await expect(
      mapWithConcurrency([1, 2, 3, 4, 5, 6, 7, 8], 2, async (n) => {
        started.push(n);
        await new Promise((resolve) => setTimeout(resolve, 2));
        if (n === 2) throw new Error('boom');
        return n;
      }),
    ).rejects.toThrow('boom');
    expect(started.length).toBeLessThan(8);
  });

  it('mapWithConcurrency handles an empty list', async () => {
    await expect(mapWithConcurrency([], 3, async () => 1)).resolves.toEqual([]);
  });

  it('downloadZip prints sheets 3 at a time and keeps order-number order in the ZIP', async () => {
    expect(ZIP_RENDER_CONCURRENCY).toBe(3);
    let running = 0;
    let peak = 0;
    const renderHtml = jest.fn(async (html: string) => {
      running++;
      peak = Math.max(peak, running);
      const n = Number(/ORD-(\d+)/.exec(html)?.[1] ?? 0);
      await new Promise((resolve) => setTimeout(resolve, 20 - n)); // later orders finish first
      running--;
      return Buffer.from(`pdf-${n}`);
    });
    const service = new OmsInstructionPdfService({} as never, { renderHtml } as never);
    const sheets = Array.from({ length: 10 }, (_, i) => ({ orderNumber: `ORD-${i}` }));
    jest
      .spyOn(service as never as { loadSheetsSorted: () => Promise<unknown> }, 'loadSheetsSorted')
      .mockResolvedValue(sheets);
    const { buffer, filename } = await service.downloadZip(user, sheets.map((s) => s.orderNumber));
    expect(filename).toMatch(/^instructions-\d{4}-\d{2}-\d{2}\.zip$/);
    expect(renderHtml).toHaveBeenCalledTimes(10);
    expect(peak).toBe(3);
    const names = [...buffer.toString('latin1').matchAll(/ORD-\d+\.pdf/g)].map((m) => m[0]);
    const unique = [...new Set(names)];
    expect(unique).toEqual(Array.from({ length: 10 }, (_, i) => `ORD-${i}.pdf`));
  });
});

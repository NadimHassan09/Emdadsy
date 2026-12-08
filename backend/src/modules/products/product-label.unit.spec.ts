import { NotFoundException } from '@nestjs/common';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import {
  buildProductLabelData,
  parseProductLabelCode,
  productLabelQrText,
  renderProductLabelHtml,
  rotationMethodFor,
} from './product-label.util';
import { ProductLabelService } from './product-label.service';
import { ProductsService } from './products.service';

const P = '22222222-2222-4222-8222-222222222222';
const L = '33333333-3333-4333-8333-333333333333';

const product = {
  id: P,
  name: 'قهوة عربية <Premium>',
  sku: 'COF-001',
  weightKg: '1.5000',
  lengthCm: '10.00',
  widthCm: '20.50',
  heightCm: '5',
  volumeCbm: '0.001025',
  expiryTracking: false,
};

describe('product label QR text', () => {
  it('is stable for product and lot labels', () => {
    expect(productLabelQrText(P)).toBe(`EMDADP:${P}`);
    expect(productLabelQrText(P, L)).toBe(`EMDADP:${P}:${L}`);
  });
  it('parses its own codes and a bare uuid, nothing else', () => {
    expect(parseProductLabelCode(`EMDADP:${P}`)).toEqual({ productId: P, lotId: null, viaPrefix: true });
    expect(parseProductLabelCode(` emdadp:${P}:${L} `)).toEqual({ productId: P, lotId: L, viaPrefix: true });
    expect(parseProductLabelCode(P)).toEqual({ productId: P, lotId: null, viaPrefix: false });
    expect(parseProductLabelCode('EMDADP:not-a-uuid')).toBeNull();
    expect(parseProductLabelCode('COF-001')).toBeNull();
    expect(parseProductLabelCode('')).toBeNull();
  });
});

describe('rotation method', () => {
  it('FEFO when the product tracks expiry or the lot has an expiry date, else FIFO', () => {
    expect(rotationMethodFor(true)).toBe('FEFO');
    expect(rotationMethodFor(false, '2027-01-01')).toBe('FEFO');
    expect(rotationMethodFor(false, null)).toBe('FIFO');
    expect(rotationMethodFor(undefined)).toBe('FIFO');
  });
});

describe('buildProductLabelData', () => {
  it('product label: FIFO, measurements, no lot, no stock', () => {
    const d = buildProductLabelData({ product });
    expect(d).toMatchObject({
      productId: P,
      sku: 'COF-001',
      qrText: `EMDADP:${P}`,
      weightKg: '1.5',
      dimensionsCm: '10 × 20.5 × 5',
      volumeCbm: '0.001025',
      rotation: 'FIFO',
      lot: null,
      locations: { shown: [], total: 0 },
    });
  });
  it('missing measurements stay null (never invented)', () => {
    const d = buildProductLabelData({ product: { ...product, weightKg: null, heightCm: null, volumeCbm: null } });
    expect(d.weightKg).toBeNull();
    expect(d.dimensionsCm).toBeNull();
    expect(d.volumeCbm).toBeNull();
  });
  it('lot label with expiry: FEFO, lot number, expiry date, lot QR', () => {
    const d = buildProductLabelData({
      product,
      lot: { id: L, lotNumber: 'LOT-9', expiryDate: new Date('2027-03-05T00:00:00Z') },
    });
    expect(d.rotation).toBe('FEFO');
    expect(d.lot).toEqual({ lotNumber: 'LOT-9', expiryDate: '2027-03-05' });
    expect(d.qrText).toBe(`EMDADP:${P}:${L}`);
  });
  it('expiry-tracked product is FEFO even without a lot; lot without expiry shows no date', () => {
    expect(buildProductLabelData({ product: { ...product, expiryTracking: true } }).rotation).toBe('FEFO');
    const d = buildProductLabelData({ product, lot: { id: L, lotNumber: 'L1', expiryDate: null } });
    expect(d.lot).toEqual({ lotNumber: 'L1', expiryDate: null });
    expect(d.rotation).toBe('FIFO');
  });
  it('locations: single, de-duplicated, and many (first few shown, total kept)', () => {
    expect(buildProductLabelData({ product, locationNames: ['A-01', 'A-01'] }).locations).toEqual({
      shown: ['A-01'],
      total: 1,
    });
    const many = buildProductLabelData({ product, locationNames: ['B5', 'B1', 'B2', 'B3', 'B4'] }).locations;
    expect(many.total).toBe(5);
    expect(many.shown).toEqual(['B1', 'B2', 'B3']);
  });
});

describe('renderProductLabelHtml', () => {
  it('escapes user text, keeps Arabic, uses the waybill page size, states the rule and location', () => {
    const html = renderProductLabelHtml(
      buildProductLabelData({
        product,
        lot: { id: L, lotNumber: 'LOT-9', expiryDate: new Date('2027-03-05T00:00:00Z') },
        locationNames: ['A-1', 'A-2'],
      }),
      'data:image/png;base64,AAA',
    );
    expect(html).toContain('size: 100mm 150mm');
    expect(html).toContain('قهوة عربية &lt;Premium&gt;');
    expect(html).not.toContain('<Premium>');
    expect(html).toContain('FEFO');
    expect(html).toContain('LOT-9');
    expect(html).toContain('2027-03-05');
    expect(html).toContain('Multiple (2): A-1, A-2');
    expect(html).toContain('data:image/png;base64,AAA');
  });
});

describe('ProductLabelService', () => {
  const user = { id: 'u', role: 'super_admin', companyId: null } as unknown as AuthPrincipal;
  function build(opts: { lot?: unknown; stock?: unknown[] } = {}) {
    const prisma = {
      lot: { findFirst: jest.fn().mockResolvedValue(opts.lot ?? null) },
      currentStock: { findMany: jest.fn().mockResolvedValue(opts.stock ?? []) },
    };
    const products = { findById: jest.fn().mockResolvedValue(product) } as unknown as ProductsService;
    const pdf = { logo: '', renderHtml: jest.fn().mockResolvedValue(Buffer.from('%PDF')) };
    return { svc: new ProductLabelService(prisma as never, products, pdf as never), prisma, products, pdf };
  }

  it('checks product access, renders a 100x150mm PDF and names the file', async () => {
    const { svc, products, pdf } = build({ stock: [{ location: { name: 'A', fullPath: 'WH/A-01' } }] });
    const out = await svc.renderLabel(P, user);
    expect(products.findById).toHaveBeenCalledWith(P, user);
    expect(pdf.renderHtml.mock.calls[0][0]).toContain('WH/A-01');
    expect(pdf.renderHtml.mock.calls[0][1]).toMatchObject({ width: '100mm', height: '150mm' });
    expect(out.filename).toBe('product-label-COF-001.pdf');
  });
  it('lot label looks the lot up under the same product and limits stock to that lot', async () => {
    const { svc, prisma } = build({ lot: { id: L, lotNumber: 'LOT 9', expiryDate: null } });
    const out = await svc.renderLabel(P, user, L);
    expect(prisma.lot.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: L, productId: P } }));
    expect(prisma.currentStock.findMany.mock.calls[0][0].where).toMatchObject({ productId: P, lotId: L });
    expect(out.filename).toBe('product-label-COF-001-LOT-9.pdf');
  });
  it('rejects a lot of another product', async () => {
    const { svc } = build({ lot: null });
    await expect(svc.renderLabel(P, user, L)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('products list search by scanned label', () => {
  function listWhere(search: string) {
    const findMany = jest.fn().mockResolvedValue([]);
    const tx = {
      $executeRaw: jest.fn(),
      product: { findMany, count: jest.fn().mockResolvedValue(0), groupBy: jest.fn().mockResolvedValue([]) },
    };
    const prisma = { $transaction: (fn: any) => fn(tx) };
    const access = {
      getReadFilterCompanyId: () => null,
      resolveWriteCompanyId: () => null,
      validateResourceOwnership: () => undefined,
    };
    const svc = new ProductsService(prisma as never, access as never, {} as never, {} as never, {} as never);
    return svc
      .list({ id: 'u', role: 'super_admin', companyId: null, tenantScope: 'all', authorizedCompanyIds: [] } as never, {
        search,
        limit: 20,
        offset: 0,
      } as never)
      .then(() => findMany.mock.calls[0][0].where);
  }
  it('EMDADP code matches the product id exactly', async () => {
    const where = await listWhere(`EMDADP:${P}:${L}`);
    expect(where.AND).toEqual([{ id: P }]);
  });
  it('bare uuid also matches by id, plain text keeps the old search', async () => {
    expect((await listWhere(P)).AND[0].OR[0]).toEqual({ id: P });
    const plain = (await listWhere('coffee')).AND[0].OR;
    expect(plain).toHaveLength(4);
    expect(plain[0]).toEqual({ name: { contains: 'coffee', mode: 'insensitive' } });
  });
});

import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';

import { ClientCreateProductDto } from '../../modules/client-portal/products/dto/client-create-product.dto';
import { CreateProductDto } from '../../modules/products/dto/create-product.dto';
import { UpdateProductDto } from '../../modules/products/dto/update-product.dto';
import { assertProductsMeasured, isProductMeasured } from './product-measurements';

const STRICT = { whitelist: true, forbidNonWhitelisted: true };
const errorsOf = <T extends object>(cls: new () => T, body: Record<string, unknown>) =>
  validateSync(plainToInstance(cls, body) as object, STRICT).map((e) => e.property);

const base = { companyId: '00000000-0000-4000-8000-000000000001', name: 'P', sku: 'SKU-1' };
const measured = { weightKg: 0.5, lengthCm: 10, widthCm: 8, heightCm: 4 };

describe('FIN-0011 product weight and dimensions', () => {
  it('FIN-0011 staff may create a product without weight and dimensions; when given they must be above 0', () => {
    expect(errorsOf(CreateProductDto, base)).toEqual([]);
    expect(errorsOf(CreateProductDto, { ...base, ...measured })).toEqual([]);
    expect(errorsOf(CreateProductDto, { ...base, weightKg: 0 })).toEqual(['weightKg']);
    expect(errorsOf(CreateProductDto, { ...base, lengthCm: -1 })).toEqual(['lengthCm']);
  });

  it('FIN-0011 the client cannot enter weight or dimensions', () => {
    const { companyId: _c, ...clientBase } = base;
    expect(errorsOf(ClientCreateProductDto, clientBase)).toEqual([]);
    for (const [k, v] of Object.entries(measured)) {
      expect(errorsOf(ClientCreateProductDto, { ...clientBase, [k]: v })).toEqual([k]);
    }
  });

  it('FIN-0011 an edit may change weight and dimensions but not remove them', () => {
    expect(errorsOf(UpdateProductDto, { name: 'Renamed' })).toEqual([]);
    expect(errorsOf(UpdateProductDto, measured)).toEqual([]);
    for (const k of Object.keys(measured)) {
      for (const bad of [null, 0]) expect(errorsOf(UpdateProductDto, { [k]: bad })).toEqual([k]);
    }
  });

  it('FIN-0011 a product is measured only when weight, length, width and height are all above 0', () => {
    expect(isProductMeasured(measured)).toBe(true);
    expect(isProductMeasured({ ...measured, heightCm: null })).toBe(false);
    expect(isProductMeasured({ ...measured, weightKg: '0' })).toBe(false);
    expect(isProductMeasured({})).toBe(false);
  });

  it('FIN-0011 an order with an unmeasured product is refused and names it', () => {
    expect(() => assertProductsMeasured([{ sku: 'A', ...measured }])).not.toThrow();
    expect(() => assertProductsMeasured([{ sku: 'A', ...measured }, { sku: 'NEW-1' }])).toThrow(BadRequestException);
    expect(() => assertProductsMeasured([{ sku: 'NEW-1' }])).toThrow(/NEW-1/);
  });
});

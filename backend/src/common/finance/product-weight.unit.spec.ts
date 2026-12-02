import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';

import { ClientCreateProductDto } from '../../modules/client-portal/products/dto/client-create-product.dto';
import { CreateProductDto } from '../../modules/products/dto/create-product.dto';
import { UpdateProductDto } from '../../modules/products/dto/update-product.dto';
import { PRODUCT_WEIGHT_MESSAGE } from './product-weight';

const weightErrors = (cls: new () => object, body: object) =>
  validateSync(plainToInstance(cls, body) as object)
    .filter((e) => e.property === 'weightKg')
    .flatMap((e) => Object.values(e.constraints ?? {}));

describe('FIN-0011 product weight required', () => {
  it('FIN-0011 a new product without a weight, or with 0, is refused (admin and client)', () => {
    for (const cls of [CreateProductDto, ClientCreateProductDto]) {
      for (const body of [{}, { weightKg: '' }, { weightKg: null }, { weightKg: 0 }, { weightKg: -1 }, { weightKg: 'x' }]) {
        expect(weightErrors(cls, { name: 'P', ...body })).toContain(PRODUCT_WEIGHT_MESSAGE);
      }
      expect(weightErrors(cls, { name: 'P', weightKg: '0.25' })).toEqual([]);
    }
  });
  it('FIN-0011 an edit may change the weight but not remove it', () => {
    expect(weightErrors(UpdateProductDto, {})).toEqual([]);
    expect(weightErrors(UpdateProductDto, { weightKg: 1.5 })).toEqual([]);
    for (const weightKg of [null, 0, '0']) {
      expect(weightErrors(UpdateProductDto, { weightKg })).toContain(PRODUCT_WEIGHT_MESSAGE);
    }
  });
});

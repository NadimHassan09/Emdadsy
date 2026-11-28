import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ConflictException } from '@nestjs/common';

import { CreateInboundOrderLineDto } from '../inbound/dto/create-inbound.dto';
import { ReceiveLineDto } from '../inbound/dto/receive-line.dto';
import { CreateOutboundOrderLineDto } from '../outbound/dto/create-outbound.dto';
import { InternalTransferDto } from '../inventory/dto/internal-transfer.dto';
import { CreateWarehouseDto } from '../warehouses/dto/create-warehouse.dto';
import { CreateLocationDto } from '../locations/dto/create-location.dto';
import { rethrowRoleConstraintViolation } from './users.service';

const U = '11111111-1111-4111-8111-111111111111';
const errs = async (cls: any, o: object) => (await validate(plainToInstance(cls, o))).map((e) => e.property);

describe('F6 validation hardening', () => {
  it('rejects absurd quantities (1e9) but accepts normal ones', async () => {
    expect(await errs(CreateInboundOrderLineDto, { productId: U, expectedQuantity: 1e9 })).toContain('expectedQuantity');
    expect(await errs(CreateInboundOrderLineDto, { productId: U, expectedQuantity: 5 })).toEqual([]);
    expect(await errs(ReceiveLineDto, { quantity: 1e9, locationId: U })).toContain('quantity');
    expect(await errs(CreateOutboundOrderLineDto, { productId: U, requestedQuantity: 1e9 })).toContain('requestedQuantity');
    expect(await errs(InternalTransferDto, { productId: U, fromLocationId: U, toLocationId: U, quantity: 1e9 })).toContain('quantity');
  });

  it('treats whitespace-only names as empty', async () => {
    expect(await errs(CreateWarehouseDto, { name: '   ' })).toContain('name');
    expect(await errs(CreateLocationDto, { warehouseId: U, name: '  \t ', type: 'bin' })).toContain('name');
    expect(await errs(CreateWarehouseDto, { name: ' Main ' })).not.toContain('name');
  });

  it('maps the legacy role CHECK violation to a 409, not a 500', () => {
    expect(() => rethrowRoleConstraintViolation(new Error('violates check constraint "chk_user_company_role"'))).toThrow(ConflictException);
    expect(() => rethrowRoleConstraintViolation(new Error('other'))).toThrow('other');
  });
});

import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { PrismaService } from '../../common/prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { CreateWarehouseDto } from './dto/create-warehouse.dto';
import { UpdateWarehouseDto } from './dto/update-warehouse.dto';
import { WarehousesService } from './warehouses.service';

describe('Warehouse country: Syria', () => {
  it('create DTO accepts country SY', async () => {
    const dto = plainToInstance(CreateWarehouseDto, { name: 'Damascus WH', country: 'SY', city: 'Damascus' });
    expect(await validate(dto)).toHaveLength(0);
  });

  it('update DTO accepts country SY', async () => {
    const dto = plainToInstance(UpdateWarehouseDto, { country: 'SY' });
    expect(await validate(dto)).toHaveLength(0);
  });

  function makeService() {
    const create = jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'wh-1', status: 'active', createdAt: new Date(), ...data }));
    const tx = { warehouse: { create }, $executeRaw: jest.fn() };
    const prisma = {
      $transaction: jest.fn().mockImplementation((fn: (t: unknown) => unknown) => fn(tx)),
    } as unknown as PrismaService;
    const realtime = { emitWarehouseCreated: jest.fn() } as unknown as RealtimeService;
    const audit = { log: jest.fn(), fromPrincipal: jest.fn() } as unknown as AuditLogService;
    return { service: new WarehousesService(prisma, realtime, audit), create };
  }

  const user = { id: 'u-1' } as unknown as AuthPrincipal;

  it('stores SY when the form sends Syria', async () => {
    const { service, create } = makeService();
    const wh = await service.create(user, { name: 'Damascus WH', code: 'WH-900', country: 'SY', city: 'Damascus' });
    expect(create.mock.calls[0][0].data.country).toBe('SY');
    expect(wh.country).toBe('SY');
  });

  it('defaults a new warehouse to Syria when no country is sent', async () => {
    const { service, create } = makeService();
    await service.create(user, { name: 'No country WH', code: 'WH-901' });
    expect(create.mock.calls[0][0].data.country).toBe('SY');
  });
});

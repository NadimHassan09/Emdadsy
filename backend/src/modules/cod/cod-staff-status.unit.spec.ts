import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';

import { InvalidStateException } from '../../common/errors/domain-exceptions';
import { assertStaffCodTransition } from './cod-staff-status.rule';
import { buildCodStatusCountWhere, toCodStatusCounts } from './cod-list-filter.util';
import { SetCodStatusByScanDto, UpdateCodStatusDto } from './dto/cod.dto';

describe('FIN-0043 staff COD status rule', () => {
  it('FIN-0043 pending to available allowed', () => {
    expect(() => assertStaffCodTransition('pending', 'available')).not.toThrow();
  });
  it('FIN-0043 available to pending allowed', () => {
    expect(() => assertStaffCodTransition('available', 'pending')).not.toThrow();
  });
  it('FIN-0043 paid_out is never a staff target', () => {
    expect(() => assertStaffCodTransition('available', 'paid_out')).toThrow(BadRequestException);
  });
  it('FIN-0043 returned is never a staff target', () => {
    expect(() => assertStaffCodTransition('pending', 'returned')).toThrow(BadRequestException);
  });
  it('FIN-0043 a paid_out or returned record cannot be changed by staff', () => {
    expect(() => assertStaffCodTransition('paid_out', 'pending')).toThrow(InvalidStateException);
    expect(() => assertStaffCodTransition('returned', 'available')).toThrow(InvalidStateException);
  });
  it('FIN-0043 DTOs accept only pending and available', () => {
    const errs = (cls: any, body: object) => validateSync(plainToInstance(cls, body)).length;
    for (const s of ['pending', 'available']) {
      expect(errs(UpdateCodStatusDto, { status: s })).toBe(0);
      expect(errs(SetCodStatusByScanDto, { code: 'X', status: s })).toBe(0);
    }
    for (const s of ['paid_out', 'returned', 'settled']) {
      expect(errs(UpdateCodStatusDto, { status: s })).toBeGreaterThan(0);
      expect(errs(SetCodStatusByScanDto, { code: 'X', status: s })).toBeGreaterThan(0);
    }
  });
});

describe('FIN-0210 COD status counts', () => {
  it('FIN-0210 counts ignore the status filter but keep the other filters', () => {
    const where = buildCodStatusCountWhere({ companyId: 'c1', status: 'pending', search: 'abc' });
    expect(where.status).toBeUndefined();
    expect(where.companyId).toBe('c1');
    expect(where.OR).toBeDefined();
  });
  it('FIN-0210 every status has a count and all equals their sum', () => {
    const counts = toCodStatusCounts([
      { status: 'pending', _count: { _all: 3 } },
      { status: 'returned', _count: { _all: 2 } },
    ]);
    expect(counts).toEqual({ all: 5, pending: 3, available: 0, paid_out: 0, returned: 2, invalidated: 0, settled: 0 });
  });
});

describe('FIN-0143 client COD page read only', () => {
  it('FIN-0143 client COD routes are read only (GET)', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { ClientOmsOrdersController } = require('../client-portal/oms/client-oms-orders.controller');
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { METHOD_METADATA, PATH_METADATA } = require('@nestjs/common/constants');
    const proto = ClientOmsOrdersController.prototype;
    const codRoutes = Object.getOwnPropertyNames(proto)
      .map((name) => ({ name, path: String(Reflect.getMetadata(PATH_METADATA, proto[name]) ?? ''), method: Reflect.getMetadata(METHOD_METADATA, proto[name]) }))
      .filter((r) => /cod/i.test(r.path));
    expect(codRoutes.map((r) => r.path).sort()).toEqual(['cod-report', 'cod-report/export']);
    for (const r of codRoutes) expect([r.path, r.method]).toEqual([r.path, 0 /* RequestMethod.GET */]);
  });
});

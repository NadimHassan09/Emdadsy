/**
 * Owner list of 2026-12-07: an export follows the page.
 *  - ticked COD rows / returns export only those rows (POST body, still inside the filters);
 *  - the client COD "Returned" card is a valid filter;
 *  - nested group-by levels sort the OMS list and the export (labels = the page's labels);
 *  - the export POSTs stay available to read-only roles; money exports stay refused where they were.
 */
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { randomUUID } from 'node:crypto';

import { isMoneyExportRefused } from '../../common/auth/fixed-roles';
import { ReadOnlyRoleGuard } from '../../common/auth/read-only-role.guard';
import { ClientCodReportQueryDto } from '../client-portal/oms/dto/client-cod-report-query.dto';
import { codExportWhere } from '../cod/cod-records.service';
import { CodRecordsExportDto } from '../cod/dto/cod.dto';
import { OmsReturnsExportDto, OmsReturnsService } from '../oms-returns/oms-returns.service';
import { ListOmsOrdersQueryDto } from './dto/list-oms-orders-query.dto';
import { omsGroupHeaders } from './oms-orders-csv.service';
import { omsGroupLabel, omsMainStatus, parseOmsGroupBy, sortByOmsGroups, type OmsGroupSource } from './oms-group-by';

const errors = <T extends object>(cls: new () => T, plain: object) =>
  validateSync(plainToInstance(cls, plain) as object).map((e) => e.property);

describe('COD and returns exports take the ticked rows', () => {
  it('codExportWhere narrows the list filter to the ticked ids (duplicates and blanks dropped)', () => {
    const where = { companyId: 'c' };
    expect(codExportWhere(where, undefined)).toBe(where);
    expect(codExportWhere(where, [])).toBe(where);
    expect(codExportWhere(where, ['a', ' a ', '', 'b'])).toEqual({ AND: [where, { id: { in: ['a', 'b'] } }] });
  });

  it('the export bodies accept up to 500 UUIDs and refuse anything else', () => {
    const ids = Array.from({ length: 500 }, () => randomUUID());
    for (const cls of [CodRecordsExportDto, OmsReturnsExportDto] as const) {
      expect(errors(cls as never, { ids })).toEqual([]);
      expect(errors(cls as never, { ids: [...ids, randomUUID()] })).toContain('ids');
      expect(errors(cls as never, { ids: ['not-a-uuid'] })).toContain('ids');
      expect(errors(cls as never, { ids: 'x' })).toContain('ids');
    }
  });

  it('the returns export reads only the ticked returns, inside the company filter', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const tx = { omsReturn: { findMany }, $executeRaw: jest.fn(), $executeRawUnsafe: jest.fn(), $queryRaw: jest.fn().mockResolvedValue([]) };
    const prisma = { $transaction: (fn: (t: unknown) => unknown) => fn(tx) };
    const access = { readCompanyIdCatalogFilter: () => 'co-1' };
    const svc = Object.create(OmsReturnsService.prototype) as OmsReturnsService;
    Object.assign(svc, { prisma, companyAccess: access });
    const user = { id: 'u', role: 'super_admin', companyId: null, tenantScope: 'all', authorizedCompanyIds: [] } as never;
    await svc.listForExport(user, { status: 'completed', ids: ['r1', 'r2', 'r1'] } as never);
    const where = findMany.mock.calls[0][0].where;
    expect(where.AND[1]).toEqual({ id: { in: ['r1', 'r2'] } });
    expect(where.AND[0]).toMatchObject({ status: 'completed' });
  });
});

describe('client COD Returned card', () => {
  it('codStatus=returned is a valid filter', () => {
    expect(errors(ClientCodReportQueryDto, { codStatus: 'returned' })).toEqual([]);
    expect(errors(ClientCodReportQueryDto, { codStatus: 'nope' })).toContain('codStatus');
  });
});

describe('nested group-by (OMS orders)', () => {
  const row = (over: Partial<OmsGroupSource>): OmsGroupSource => ({ status: 'delivered', ...over });

  it('parses levels from a URL or a body, keeps the order, drops unknown and repeated keys', () => {
    expect(parseOmsGroupBy('client,city')).toEqual(['client', 'city']);
    expect(parseOmsGroupBy(['status', 'nope', 'status', 'carrier'])).toEqual(['status', 'carrier']);
    expect(parseOmsGroupBy(undefined)).toEqual([]);
  });

  it('the list query accepts "client,city" and refuses unknown keys', () => {
    expect(errors(ListOmsOrdersQueryDto, { groupBy: 'client,city' })).toEqual([]);
    expect(plainToInstance(ListOmsOrdersQueryDto, { groupBy: 'client,city' }).groupBy).toEqual(['client', 'city']);
    expect(errors(ListOmsOrdersQueryDto, { groupBy: 'client,phone' })).toContain('groupBy');
  });

  it('labels match the page: missing values are "—", product is the first line, carrier prefers the resolved name', () => {
    expect(omsGroupLabel(row({ city: '  ' }), 'city')).toBe('—');
    expect(omsGroupLabel(row({ company: { name: 'Acme' } }), 'client')).toBe('Acme');
    expect(omsGroupLabel(row({ contents: [{ name: null, sku: 'SKU-1' }, { name: 'B' }] }), 'product')).toBe('SKU-1');
    expect(omsGroupLabel(row({ shippingCarrierName: 'Babel Express', carrier: 'x' }), 'carrier')).toBe('Babel Express');
  });

  it('status is the main status of the page: picking/packing → processing, shipping stages → ready to ship', () => {
    expect(omsMainStatus(row({ status: 'ready_to_ship', linkedOutboundOrder: { status: 'packing' } }))).toBe('processing');
    expect(omsMainStatus(row({ status: 'processing', linkedOutboundOrder: { status: 'waiting_for_shipping_details' } }))).toBe('ready_to_ship');
    expect(omsMainStatus(row({ status: 'out_for_delivery' }))).toBe('shipped');
    expect(omsGroupLabel(row({ status: 'return_pending_receipt' }), 'status')).toBe('return pending receipt');
  });

  it('sorts by every level in turn, "—" last, and keeps the original order inside a group', () => {
    const rows = [
      { id: 1, city: 'Homs', company: { name: 'B' } },
      { id: 2, city: null, company: { name: 'A' } },
      { id: 3, city: 'Aleppo', company: { name: 'B' } },
      { id: 4, city: 'Homs', company: { name: 'A' } },
      { id: 5, city: 'Aleppo', company: { name: 'B' } },
    ];
    const byClientCity = sortByOmsGroups(rows, ['client', 'city'], (r) => row(r));
    expect(byClientCity.map((r) => r.id)).toEqual([4, 2, 3, 5, 1]);
    expect(sortByOmsGroups(rows, [], (r) => row(r))).toBe(rows);
  });

  it('the export headers name each level', () => {
    expect(omsGroupHeaders('client,city', false)).toEqual(['Group 1: Client', 'Group 2: City']);
    expect(omsGroupHeaders(['status'], true)).toEqual(['تجميع 1: الحالة']);
    expect(omsGroupHeaders(undefined, false)).toEqual([]);
  });
});

describe('export POSTs and the role guards', () => {
  const guard = new ReadOnlyRoleGuard(new Reflector());
  const ctx = (role: string, method: string, url: string) =>
    ({
      getHandler: () => function handler() {},
      getClass: () => class Controller {},
      switchToHttp: () => ({ getRequest: () => ({ user: { role }, method, url }) }),
    }) as unknown as ExecutionContext;

  it('a viewer keeps the COD and returns exports (they change nothing)', () => {
    for (const url of ['/api/cod/records/export', '/api/cod/records/export.pdf', '/api/oms/returns/export']) {
      expect(guard.canActivate(ctx('viewer', 'POST', url))).toBe(true);
    }
  });

  it('a viewer still cannot write anything else under those paths', () => {
    for (const url of ['/api/cod/records/abc/status', '/api/oms/returns', '/api/cod/records/export/x', '/api/oms/returns/export-all']) {
      expect(() => guard.canActivate(ctx('viewer', 'POST', url))).toThrow(ForbiddenException);
    }
  });

  it('money-hidden roles are still refused the COD and returns exports, whatever the method', () => {
    for (const role of ['oms_readonly', 'wms_readonly', 'inventory_controller']) {
      expect(isMoneyExportRefused(role, '/api/cod/records/export')).toBe(true);
      expect(isMoneyExportRefused(role, '/api/oms/returns/export')).toBe(true);
    }
  });
});

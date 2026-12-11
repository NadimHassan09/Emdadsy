/**
 * Owner 2026-12-11: the AI assistant reads live data (read only). Filters run in SQL, newest first,
 * exact counts, recipient contact only when allowed, never emails or passwords, money rules unchanged.
 */
import { UserRole } from '@prisma/client';

import { CompanyAccessService } from '../../../common/company-access/company-access.service';
import { AuthPrincipal } from '../../../common/auth/current-user.types';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { REPORTING_ENTITIES } from './reporting-schema.allowlist';
import { LIVE_DEFAULT_FIELDS, LIVE_EXTRA_FIELDS, LIVE_MAX_ROWS, isForbiddenLiveField } from './live-data';
import { ReportingQueryService } from './reporting-query.service';

const admin: AuthPrincipal = { id: 'u1', role: UserRole.super_admin, companyId: null, tenantScope: 'all', authorizedCompanyIds: [] };
const finance: AuthPrincipal = { ...admin, id: 'u2', role: UserRole.finance };
const clientUser: AuthPrincipal = {
  id: 'u3',
  role: UserRole.client_admin,
  companyId: 'c-1',
  tenantScope: 'restricted',
  authorizedCompanyIds: ['c-1'],
} as AuthPrincipal;
const moneyHidden: AuthPrincipal = { ...admin, id: 'u4', role: UserRole.inventory_controller };

function omsRow(i: number) {
  return {
    id: `o-${i}`,
    companyId: 'c-1',
    orderNumber: `OMS-2026-0000${i}`,
    status: 'delivered',
    city: 'Damascus',
    district: null,
    carrier: 'babel',
    paymentMethod: 'cod',
    subtotal: 10,
    shippingFee: 2,
    codAmount: 12,
    currency: 'USD',
    requiredShipDate: null,
    createdAt: new Date('2026-12-10T08:30:00Z'),
    updatedAt: new Date('2026-12-10T08:30:00Z'),
    company: { name: 'Acme' },
    trackingNumber: '260308607006',
    recipientName: 'Test Recipient',
    recipientPhone: '0900000000',
    addressLine1: 'Street 1',
    addressLine2: null,
  };
}

function setup(model: string, rows: unknown[], count = rows.length) {
  const executed: string[] = [];
  const findMany = jest.fn().mockResolvedValue(rows);
  const countFn = jest.fn().mockResolvedValue(count);
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    $executeRawUnsafe: jest.fn().mockImplementation((sql: string) => {
      executed.push(sql);
      return Promise.resolve(1);
    }),
    [model]: { findMany, count: countFn },
  };
  const prisma = { $transaction: jest.fn().mockImplementation((cb: (t: typeof tx) => unknown) => cb(tx)) };
  const svc = new ReportingQueryService(
    prisma as unknown as PrismaService,
    { getReadFilterCompanyId: jest.fn(() => undefined) } as unknown as CompanyAccessService,
  );
  return { svc, findMany, countFn, executed };
}

describe('live data for the assistant', () => {
  it('the last 10 OMS orders: newest first in SQL, exact count, default details incl. recipient contact', async () => {
    const { svc, findMany, countFn, executed } = setup('omsOrder', [omsRow(1), omsRow(2)], 7_342);
    const out = await svc.executeLive(admin, { entity: 'oms_orders', limit: 10 }, { allowContact: true });

    const args = findMany.mock.calls[0][0];
    expect(args.take).toBe(10);
    expect(args.orderBy).toEqual([{ createdAt: 'desc' }]);
    expect(countFn).toHaveBeenCalledTimes(1);
    expect(out.total).toBe(7_342); // exact, not capped at a scan limit
    expect(out.returned).toBe(2);
    expect(out.columns.map((c) => c.key)).toEqual(LIVE_DEFAULT_FIELDS.oms_orders);
    expect(out.rows[0]).toMatchObject({
      orderNumber: 'OMS-2026-00001',
      companyName: 'Acme',
      recipientName: 'Test Recipient',
      recipientPhone: '0900000000',
      trackingNumber: '260308607006',
      createdAt: '2026-12-10 08:30',
    });
    expect(executed).toContain('SET LOCAL TRANSACTION READ ONLY');
  });

  it('filters run in SQL (status enum, text ignores case, dates), so nothing is missed past a scan limit', async () => {
    const { svc, findMany, countFn } = setup('omsOrder', []);
    await svc.executeLive(
      admin,
      {
        entity: 'oms_orders',
        filters: [
          { field: 'status', op: 'eq', value: 'Delivered' },
          { field: 'city', op: 'eq', value: 'damascus' },
          { field: 'createdAt', op: 'gte', value: '2026-11-01' },
        ],
      },
      { allowContact: true },
    );
    const where = JSON.stringify(findMany.mock.calls[0][0].where);
    expect(where).toContain('"status":{"in":["delivered"]}');
    expect(where).toContain('"city":{"equals":"damascus","mode":"insensitive"}');
    expect(where).toContain('"createdAt":{"gte":"2026-11-01T00:00:00.000Z"}');
    expect(countFn.mock.calls[0][0].where).toEqual(findMany.mock.calls[0][0].where);
  });

  it('looks up an order by number and by tracking number (AWB)', async () => {
    const { svc, findMany } = setup('omsOrder', [omsRow(1)]);
    await svc.executeLive(admin, { entity: 'oms_orders', filters: [{ field: 'trackingNumber', op: 'eq', value: '260308607006' }] }, { allowContact: true });
    expect(JSON.stringify(findMany.mock.calls[0][0].where)).toContain('"trackingNumber":{"equals":"260308607006","mode":"insensitive"}');
  });

  it('caps rows at the live maximum', async () => {
    const { svc, findMany } = setup('omsOrder', []);
    await svc.executeLive(admin, { entity: 'oms_orders', limit: 500 }, { allowContact: true });
    expect(findMany.mock.calls[0][0].take).toBe(LIVE_MAX_ROWS);
  });

  it('without contact permission: no recipient name, phone or address, and asking for them is refused', async () => {
    const { svc, findMany } = setup('omsOrder', [omsRow(1)]);
    const out = await svc.executeLive(admin, { entity: 'oms_orders' }, { allowContact: false });
    expect(out.columns.map((c) => c.key)).not.toEqual(expect.arrayContaining(['recipientName']));
    expect(JSON.stringify(out.rows)).not.toMatch(/Test Recipient|0900000000|Street 1/);
    expect(JSON.stringify(findMany.mock.calls[0][0].select)).not.toMatch(/recipient|address/i);
    await expect(
      svc.executeLive(admin, { entity: 'oms_orders', fields: ['orderNumber', 'recipientPhone'] }, { allowContact: false }),
    ).rejects.toThrow(/not available/i);
  });

  it('never reads emails, passwords, tokens or secrets, even with contact permission', async () => {
    const { svc, findMany } = setup('omsOrder', []);
    for (const field of ['email', 'contactEmail', 'passwordHash', 'apiKey', 'refreshToken', 'webhookSecret']) {
      await expect(svc.executeLive(admin, { entity: 'oms_orders', fields: [field] }, { allowContact: true })).rejects.toThrow();
      await expect(
        svc.executeLive(admin, { entity: 'oms_orders', filters: [{ field, op: 'eq', value: 'x' }] }, { allowContact: true }),
      ).rejects.toThrow();
    }
    expect(findMany).not.toHaveBeenCalled();
    for (const extras of Object.values(LIVE_EXTRA_FIELDS)) {
      for (const k of Object.keys(extras)) expect(isForbiddenLiveField(k)).toBe(false);
    }
  });

  it('the chat-only fields never enter the report allowlist (reports stay without recipient data)', () => {
    for (const [entity, extras] of Object.entries(LIVE_EXTRA_FIELDS)) {
      for (const ex of Object.values(extras)) {
        if (ex.contact) expect(REPORTING_ENTITIES[entity].fields[ex.key]).toBeUndefined();
      }
    }
  });

  it('a client company user only reads their own company', async () => {
    const { svc, findMany } = setup('omsOrder', []);
    await svc.executeLive(clientUser, { entity: 'oms_orders' }, { allowContact: true });
    expect(JSON.stringify(findMany.mock.calls[0][0].where)).toContain('"companyId":"c-1"');
    await expect(
      svc.executeLive(clientUser, { entity: 'oms_orders', filters: [{ field: 'companyId', op: 'eq', value: 'c-2' }] }, { allowContact: true }),
    ).rejects.toThrow(/forbidden/i);
  });

  it('a money-hidden role gets no money: money columns drop out of the defaults and money tables are refused', async () => {
    const { svc } = setup('omsOrder', [omsRow(1)]);
    const out = await svc.executeLive(moneyHidden, { entity: 'oms_orders' }, { allowContact: true });
    expect(out.columns.map((c) => c.key)).not.toContain('codAmount');
    expect(JSON.stringify(out.rows)).not.toContain('"codAmount"');
    await expect(svc.executeLive(moneyHidden, { entity: 'cod_records' }, { allowContact: true })).rejects.toThrow();
    // finance keeps money
    const f = setup('omsOrder', [omsRow(1)]);
    const fin = await f.svc.executeLive(finance, { entity: 'oms_orders' }, { allowContact: true });
    expect(fin.columns.map((c) => c.key)).toContain('codAmount');
  });

  it('counts per status (grouped) use the SQL filters too and report the number of matching rows', async () => {
    const rows = [omsRow(1), omsRow(2), { ...omsRow(3), status: 'cancelled' }];
    const { svc, findMany } = setup('omsOrder', rows);
    const out = await svc.executeLive(
      admin,
      { entity: 'oms_orders', groupBy: ['status'], aggregations: [{ fn: 'count', field: '*', as: 'orders' }], filters: [{ field: 'city', op: 'eq', value: 'Damascus' }] },
      { allowContact: true },
    );
    expect(JSON.stringify(findMany.mock.calls[0][0].where)).toContain('"city":{"equals":"Damascus","mode":"insensitive"}');
    expect(out.grouped).toBe(true);
    expect(out.total).toBe(3);
    expect(out.rows).toEqual(expect.arrayContaining([{ status: 'delivered', orders: 2 }, { status: 'cancelled', orders: 1 }]));
  });

  it('OMS returns and COD show the order number from the linked order', async () => {
    const { svc, findMany } = setup('omsReturn', [
      { id: 'r1', companyId: 'c-1', status: 'requested', carrierReturnStage: null, createdAt: new Date('2026-12-01T00:00:00Z'), company: { name: 'Acme' }, omsOrder: { orderNumber: 'OMS-2026-00009' } },
    ]);
    const out = await svc.executeLive(admin, { entity: 'oms_returns' }, { allowContact: true });
    expect(JSON.stringify(findMany.mock.calls[0][0].select)).toContain('"omsOrder":{"select":{"orderNumber":true}}');
    expect(out.rows[0].orderNumber).toBe('OMS-2026-00009');
  });

  it('an unknown entity or field is refused', async () => {
    const { svc } = setup('omsOrder', []);
    await expect(svc.executeLive(admin, { entity: 'users' }, { allowContact: true })).rejects.toThrow();
    await expect(svc.executeLive(admin, { entity: 'oms_orders', fields: ['nope'] }, { allowContact: true })).rejects.toThrow();
  });
});

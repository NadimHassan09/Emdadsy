import { OutboundOrderStatus } from '@prisma/client';
import {
  normalizeOutboundStatus,
  safeOutboundStatusCounts,
  withSafeOutboundStatus,
} from './outbound-status-safe';
import { OutboundService } from './outbound.service';

describe('outbound status safety (legacy waiting_for_confirmation enum value)', () => {
  it('maps an unknown status to draft and keeps known ones', () => {
    expect(normalizeOutboundStatus('waiting_for_confirmation')).toBe(OutboundOrderStatus.draft);
    expect(normalizeOutboundStatus(null)).toBe(OutboundOrderStatus.draft);
    expect(normalizeOutboundStatus('shipped')).toBe(OutboundOrderStatus.shipped);
  });

  it('attaches statuses from a mocked raw result without crashing on an unknown value', async () => {
    const db = {
      $queryRaw: jest.fn().mockResolvedValue([
        { id: 'a', status: 'waiting_for_confirmation' },
        { id: 'b', status: 'shipped' },
      ]),
    };
    const rows = await withSafeOutboundStatus(db as any, [{ id: 'a' }, { id: 'b' }]);
    expect(rows).toEqual([
      { id: 'a', status: 'draft' },
      { id: 'b', status: 'shipped' },
    ]);
  });

  it('counts an unknown-status order as draft in the status counts', async () => {
    const db = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'bad-1' }]),
      outboundOrder: {
        groupBy: jest.fn().mockResolvedValue([{ status: 'shipped', _count: { id: 2 } }]),
        count: jest.fn().mockResolvedValue(1),
      },
    };
    const counts = await safeOutboundStatusCounts(db as any, {});
    expect(counts).toEqual({ all: 3, shipped: 2, draft: 1 });
    // the grouped query must not read the unknown row
    expect(db.outboundOrder.groupBy.mock.calls[0][0].where).toEqual({
      AND: [{}, { id: { notIn: ['bad-1'] } }],
    });
  });

  it('list() does not crash when the database holds an unknown status', async () => {
    const tx = {
      $queryRaw: jest
        .fn()
        // 1: unknown ids (counts), 2: statuses of the page rows
        .mockResolvedValueOnce([{ id: 'o1' }])
        .mockResolvedValueOnce([{ id: 'o1', status: 'waiting_for_confirmation' }]),
      outboundOrder: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'o1', orderNumber: 'OUT-1', company: { id: 'c1', name: 'Co', logoPath: null }, _count: { lines: 1 } },
        ]),
        count: jest.fn().mockResolvedValue(1),
        groupBy: jest.fn().mockResolvedValue([]),
      },
      // D-139: the list also reads which rows still wait for measurements (none here).
      outboundOrderLine: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = Object.create(OutboundService.prototype) as any;
    service.buildListWhere = jest.fn().mockResolvedValue({});
    service.prisma = {};
    jest.spyOn(require('../../common/prisma/tenant-rls'), 'withTenantRls').mockImplementation(
      (async (_p: unknown, _u: unknown, fn: (t: unknown) => unknown) => fn(tx)) as any,
    );
    const result = await service.list({} as any, { limit: 20, offset: 0 });
    expect(result.items[0].status).toBe('draft');
    expect(result.items[0].needsMeasuring).toEqual([]);
    expect(result.statusCounts).toEqual({ all: 1, draft: 1 });
    // the page query never selects the enum column
    expect(tx.outboundOrder.findMany.mock.calls[0][0].select.status).toBeUndefined();
  });
});

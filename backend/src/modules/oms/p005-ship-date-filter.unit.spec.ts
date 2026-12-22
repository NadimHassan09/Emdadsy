import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';

import { ClientOmsStatusSummaryQueryDto } from '../client-portal/oms/dto/client-oms-status-summary-query.dto';
import { ListClientOmsOrdersQueryDto } from '../client-portal/oms/dto/list-client-oms-orders-query.dto';
import { ListOmsOrdersQueryDto } from './dto/list-oms-orders-query.dto';
import { OmsDashboardOrderSummaryQueryDto } from './dto/oms-dashboard-order-summary-query.dto';
import { buildOmsOrderDateWhere } from './oms-order-status-filter.util';
import { OmsOrdersService } from './oms-orders.service';

/**
 * P-005 (D-157): the client asked for "تاريخ الشحن" beside the creation and closing dates. It is the day the order
 * went out (`out_for_delivery_at`), the same date as the "تاريخ الشحن" column of the orders export, never the
 * planned "تاريخ الشحن المطلوب".
 */
const from = new Date('2026-12-15T00:00:00.000Z');
const to = new Date('2026-12-15T23:59:59.999Z');

describe('P-005 filter by shipping date', () => {
  it('uses the day the order went out, whatever its status is now', () => {
    expect(buildOmsOrderDateWhere('shipped', from, to)).toEqual({ outForDeliveryAt: { gte: from, lte: to } });
    expect(buildOmsOrderDateWhere('shipped', from)).toEqual({ outForDeliveryAt: { gte: from } });
  });

  it('without dates it means orders that went out', () => {
    expect(buildOmsOrderDateWhere('shipped')).toEqual({ outForDeliveryAt: { not: null } });
  });

  it('creation and closing dates do not change', () => {
    expect(buildOmsOrderDateWhere('created', from, to)).toEqual({ createdAt: { gte: from, lte: to } });
    expect(JSON.stringify(buildOmsOrderDateWhere('closed', from, to))).not.toContain('outForDeliveryAt');
  });

  it.each([
    ['admin orders', ListOmsOrdersQueryDto],
    ['admin order summary', OmsDashboardOrderSummaryQueryDto],
    ['client orders', ListClientOmsOrdersQueryDto],
    ['client order summary', ClientOmsStatusSummaryQueryDto],
  ])('%s: "shipped" is accepted, an unknown date type is refused', (_name, dto) => {
    const errors = (dateMode: string) =>
      validateSync(plainToInstance(dto as new () => object, { dateMode })).filter((e) => e.property === 'dateMode');
    expect(errors('shipped')).toEqual([]);
    expect(errors('planned')).toHaveLength(1);
  });

  it('the list, its counts, its groups and its export share one filter', () => {
    const service = Object.create(OmsOrdersService.prototype) as OmsOrdersService;
    Object.assign(service, {
      companyAccess: { requireReadTenantScope: () => undefined },
    });
    const where = (
      service as unknown as { buildListWhere: (u: unknown, q: unknown) => { AND?: unknown[] } }
    ).buildListWhere({ id: 'u', role: 'super_admin' }, { dateMode: 'shipped', createdFrom: '2026-12-15', createdTo: '2026-12-15' });
    expect(where.AND).toContainEqual({ outForDeliveryAt: { gte: from, lte: to } });
  });
});

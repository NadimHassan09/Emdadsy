import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  buildOmsOrdersDrilldownUrl,
  buildOutForDeliveryFailedAttemptTile,
  buildOutboundPipelineStages,
  parseOmsOrdersSearchParams,
  summarizeOmsOrderBuckets,
} from './m1-08-dashboards';

describe('M1-08 dashboards frontend pure helpers', () => {
  it('T4.1 builds OMS orders drilldown URL preserving status, dateMode, date range, and companyId', () => {
    expect(
      buildOmsOrdersDrilldownUrl({
        status: 'delivered',
        dateMode: 'closed',
        createdFrom: '2026-11-01',
        createdTo: '2026-11-30',
        companyId: 'comp-1',
      }),
    ).toBe('/orders/oms?status=delivered&dateMode=closed&createdFrom=2026-11-01&createdTo=2026-11-30&companyId=comp-1');

    expect(buildOmsOrdersDrilldownUrl({ dateMode: 'created' })).toBe('/orders/oms?dateMode=created');
    expect(buildOmsOrdersDrilldownUrl({})).toBe('/orders/oms');
  });

  it('T4.2 parses URL search params for OmsOrdersListPage and rejects invalid dateMode', () => {
    const valid = parseOmsOrdersSearchParams(
      new URLSearchParams('status=returned&dateMode=closed&createdFrom=2026-11-01&createdTo=2026-11-30&companyId=c1'),
    );
    expect(valid).toEqual({
      status: 'returned',
      dateMode: 'closed',
      createdFrom: '2026-11-01',
      createdTo: '2026-11-30',
      companyId: 'c1',
    });

    const invalidMode = parseOmsOrdersSearchParams(new URLSearchParams('dateMode=bogus&status=delivered'));
    expect(invalidMode).toEqual({
      status: 'delivered',
    });
  });

  it('T4.1 partitions all OMS statuses cleanly into Order Summary buckets with zero double-counting', () => {
    const rows = [
      { status: 'draft', count: 1 },
      { status: 'waiting_for_confirmation', count: 6 },
      { status: 'confirmed_waiting_for_admin_approval', count: 5 },
      { status: 'processing', count: 1 },
      { status: 'ready_to_ship', count: 16 },
      { status: 'shipped', count: 502 },
      { status: 'out_for_delivery', count: 10 },
      { status: 'delivered', count: 2180 },
      { status: 'completed', count: 2 },
      { status: 'returned', count: 5244 },
      { status: 'return_pending_receipt', count: 38 },
      { status: 'cancelled', count: 1823 },
      { status: 'rejected', count: 3 },
      { status: 'failed_delivery', count: 2 },
    ];
    const summary = summarizeOmsOrderBuckets(rows);
    expect(summary.waiting).toBe(12);
    expect(summary.pending).toBe(17);
    // M1-01 (D-127): was out 512 / cancelled 1828. A leftover failed_delivery row (2) is Out for
    // delivery now, not Cancelled.
    expect(summary.out).toBe(514);
    expect(summary.delivered).toBe(2182);
    expect(summary.returned).toBe(5282);
    expect(summary.cancelled).toBe(1826);
    expect(
      summary.waiting + summary.pending + summary.out + summary.delivered + summary.returned + summary.cancelled,
    ).toBe(summary.total);
    expect(summary.total).toBe(9833);
  });

  it('T4.3 builds mutually exclusive OutboundPipeline stages without double-counting notInProgress', () => {
    const stages = buildOutboundPipelineStages({
      stages: [
        { key: 'picking', label: 'Picking', count: 10 },
        { key: 'packing', label: 'Packing', count: 5 },
        { key: 'shipping', label: 'Shipping', count: 16 },
      ],
      inProgress: 8,
      notInProgress: 23,
    });

    const sum = stages.reduce((acc, s) => acc + s.count, 0);
    expect(sum).toBe(31);
    expect(stages.map((s) => ({ key: s.key, count: s.count }))).toEqual([
      { key: 'picking', count: 10 },
      { key: 'packing', count: 5 },
      { key: 'ready', count: 16 },
    ]);
  });

  it('M1-01 the Out for delivery tile reads outForDeliveryFailedAttempt and links to the list with the sub-filter on', () => {
    const tile = buildOutForDeliveryFailedAttemptTile({ outForDeliveryFailedAttempt: 7 });
    expect(tile.value).toBe(7);
    expect(tile.to).toBe('/orders/oms?status=shipped&failedAttempt=true');
    expect(buildOutForDeliveryFailedAttemptTile({ outForDeliveryFailedAttempt: 3 }, 'comp-1').to).toBe(
      '/orders/oms?status=shipped&companyId=comp-1&failedAttempt=true',
    );
    // A missing count (older server) reads as zero, never NaN.
    expect(buildOutForDeliveryFailedAttemptTile(undefined).value).toBe(0);
  });

  it('M1-01 the dashboard stats type has no failedDelivery field and the widget has no Failed delivery tile', () => {
    const widget = readFileSync(resolve(process.cwd(), 'src/components/dashboard/OmsOverviewWidget.tsx'), 'utf8');
    const api = readFileSync(resolve(process.cwd(), 'src/api/dashboard.ts'), 'utf8');
    expect(widget).toContain('buildOutForDeliveryFailedAttemptTile(oms, cid)');
    expect(widget).not.toMatch(/failedDelivery|failed_delivery|Failed delivery/i);
    expect(api).toContain('outForDeliveryFailedAttempt: number');
    expect(api).not.toMatch(/failedDelivery/);
  });

  it('M1-01 the "failedAttempt=true" link parses back into the list filters', () => {
    const url = buildOutForDeliveryFailedAttemptTile({ outForDeliveryFailedAttempt: 1 }).to;
    expect(parseOmsOrdersSearchParams(new URLSearchParams(url.split('?')[1]))).toEqual({
      status: 'shipped',
      failedAttempt: true,
    });
    expect(parseOmsOrdersSearchParams(new URLSearchParams('status=shipped&failedAttempt=nope'))).toEqual({
      status: 'shipped',
    });
  });
});

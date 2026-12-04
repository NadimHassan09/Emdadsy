/** M1-01 (D-127): Shipped and Failed delivery merge into Out for delivery; a failed attempt is not a status. */
import { describe, expect, it, vi } from 'vitest';

import { api } from '../api/client';
import { OmsApi } from '../api/oms';
import {
  aggregateCommercialStatusCounts,
  mapOmsCommercialDisplayStatus,
  OMS_COMMERCIAL_FILTER_OPTIONS,
  omsCommercialStatusBadgeKey,
  omsCommercialStatusLabel,
} from './oms-commercial-status';
import {
  canRecordFailedAttempt,
  FAILED_ATTEMPT_COMMENT_MAX,
  failedAttemptBody,
} from './oms-failed-attempt';
import { orderMainStatus } from './oms-operational-stage';

describe('M1-01 A1 commercial status', () => {
  it('M1-01 failed_delivery and OMS shipped both label and tone as Out for delivery', () => {
    for (const status of ['shipped', 'failed_delivery', 'out_for_delivery']) {
      expect(omsCommercialStatusLabel(status)).toBe('Out for Delivery');
      expect(omsCommercialStatusLabel(status, true)).toBe('خارج للتسليم');
      expect(omsCommercialStatusBadgeKey(status)).toBe('out for delivery');
      expect(mapOmsCommercialDisplayStatus(status)).toBe('shipped');
    }
  });

  it('M1-01 the filter option list has no Failed delivery entry', () => {
    expect(OMS_COMMERCIAL_FILTER_OPTIONS.map((o) => o.value)).not.toContain('failed_delivery');
    expect(OMS_COMMERCIAL_FILTER_OPTIONS.map((o) => o.label.toLowerCase()).join('|')).not.toContain('failed');
    expect(OMS_COMMERCIAL_FILTER_OPTIONS.map((o) => o.value)).toContain('shipped');
  });

  it('M1-01 chart buckets count a legacy failed_delivery row under Out for delivery', () => {
    expect(
      aggregateCommercialStatusCounts([
        { status: 'failed_delivery', count: 2 },
        { status: 'out_for_delivery', count: 3 },
        { status: 'shipped', count: 1 },
      ]),
    ).toEqual([{ status: 'shipped', count: 6 }]);
  });
});

describe('M1-01 A8 legacy statuses are the Out for delivery stage', () => {
  it('M1-01 orderMainStatus maps legacy shipped / failed_delivery to Out for delivery', () => {
    expect(orderMainStatus({ status: 'shipped' })).toBe('shipped');
    expect(orderMainStatus({ status: 'failed_delivery' })).toBe('shipped');
    expect(orderMainStatus({ status: 'out_for_delivery' })).toBe('shipped');
  });
});

describe('M1-01 A6 who can record a failed attempt', () => {
  it('M1-01 only Out for delivery orders (and legacy shipped / failed_delivery)', () => {
    for (const s of ['out_for_delivery', 'shipped', 'failed_delivery']) expect(canRecordFailedAttempt(s)).toBe(true);
    for (const s of ['ready_to_ship', 'delivered', 'returned', 'cancelled', 'processing', 'return_pending_receipt', '', null, undefined]) {
      expect(canRecordFailedAttempt(s)).toBe(false);
    }
  });
});

describe('M1-01 A7 the record-failed-attempt call', () => {
  it('M1-01 sends { comment } trimmed when typed and {} when empty', () => {
    expect(failedAttemptBody('  customer did not answer  ')).toEqual({ comment: 'customer did not answer' });
    expect(failedAttemptBody('')).toEqual({});
    expect(failedAttemptBody('   ')).toEqual({});
    expect(failedAttemptBody(undefined)).toEqual({});
  });

  it('M1-01 the comment is limited to 500 characters', () => {
    expect(FAILED_ATTEMPT_COMMENT_MAX).toBe(500);
    expect(failedAttemptBody('x'.repeat(900)).comment).toHaveLength(500);
  });

  it('M1-01 the single and bulk calls keep their URLs and send the body', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: {} } as never);
    await OmsApi.recordFailedAttempt('o-1', ' no answer ');
    await OmsApi.recordFailedAttempt('o-2');
    await OmsApi.recordFailedAttemptBulk(['a', 'b'], 'closed shop');
    await OmsApi.recordFailedAttemptBulk(['c']);
    expect(post.mock.calls).toEqual([
      ['/oms/orders/o-1/failed-delivery', { comment: 'no answer' }],
      ['/oms/orders/o-2/failed-delivery', {}],
      ['/oms/orders/failed-delivery-bulk', { ids: ['a', 'b'], comment: 'closed shop' }],
      ['/oms/orders/failed-delivery-bulk', { ids: ['c'] }],
    ]);
    post.mockRestore();
  });
});

import { OmsOrderStatus } from '@prisma/client';

import { isOmsReturnEligibleStatus, omsStatusBeforeReturn } from './oms-return-eligibility';

describe('oms-return-eligibility', () => {
  it.each([
    OmsOrderStatus.delivered,
    OmsOrderStatus.shipped,
    OmsOrderStatus.out_for_delivery,
    OmsOrderStatus.failed_delivery,
    OmsOrderStatus.return_pending_receipt,
  ])('allows %s', (status) => {
    expect(isOmsReturnEligibleStatus(status)).toBe(true);
  });

  it.each([
    OmsOrderStatus.processing,
    OmsOrderStatus.ready_to_ship,
    OmsOrderStatus.cancelled,
    OmsOrderStatus.returned,
    null,
    undefined,
    '',
  ])('rejects %s', (status) => {
    expect(isOmsReturnEligibleStatus(status as never)).toBe(false);
  });
});

describe('M1-01 (D-127) omsStatusBeforeReturn', () => {
  async function before(previousStatus: string | undefined) {
    const tx = {
      omsOrderEvent: {
        findFirst: jest.fn().mockResolvedValue(previousStatus ? { payload: { previousStatus } } : null),
      },
    };
    return omsStatusBeforeReturn(tx as never, 'oms-1');
  }

  it('puts an order whose return started on shipped or failed_delivery back on Out for delivery', async () => {
    expect(await before('shipped')).toBe(OmsOrderStatus.out_for_delivery);
    expect(await before('failed_delivery')).toBe(OmsOrderStatus.out_for_delivery);
  });

  it('keeps the other recorded statuses and defaults to Delivered', async () => {
    expect(await before('out_for_delivery')).toBe(OmsOrderStatus.out_for_delivery);
    expect(await before('delivered')).toBe(OmsOrderStatus.delivered);
    expect(await before(undefined)).toBe(OmsOrderStatus.delivered);
  });
});

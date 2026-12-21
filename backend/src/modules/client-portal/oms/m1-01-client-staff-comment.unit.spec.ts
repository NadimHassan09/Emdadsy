import { ClientOmsOrdersService } from './client-oms-orders.service';

// M1-01 (D-127): a staff failed-attempt comment is internal; the client API never returns it.
const client = { clientId: 'c-1', companyId: 'co-1', userId: 'u-1' } as never;

describe('M1-01 client API hides staff failed-attempt comments', () => {
  it('M1-01 movement: neither a staff note nor a carrier note reaches the client (D-154)', async () => {
    const omsOrders = {
      getShippingMovement: jest.fn(async () => ({
        events: [
          { title: 'Failed attempt', labelAr: 'محاولة تسليم غير ناجحة', notes: 'customer rude, staff only', source: 'emdad' },
          { title: 'Out for delivery', labelAr: 'خرجت للتسليم مع المندوب', notes: 'Driver on the way', source: 'carrier' },
        ],
      })),
    };
    const service = new ClientOmsOrdersService({} as never, omsOrders as never, {} as never);
    const res = (await service.getShippingMovement(client, 'o-1')) as Record<string, any>;
    expect(res.events[0].notes).toBeNull();
    expect(res.events[1].notes).toBeNull();
    expect(JSON.stringify(res)).not.toMatch(/Driver on the way|staff only/);
  });

  it('M1-01 timeline: the order.failed_attempt payload has no comment', async () => {
    const omsOrders = {
      timeline: jest.fn(async () => [
        { eventType: 'order.failed_attempt', payload: { comment: 'staff only', actorId: 'u9' } },
      ]),
    };
    const service = new ClientOmsOrdersService({} as never, omsOrders as never, {} as never);
    const res = (await service.timeline(client, 'o-1')) as any[];
    expect(JSON.stringify(res)).not.toContain('staff only');
  });
});

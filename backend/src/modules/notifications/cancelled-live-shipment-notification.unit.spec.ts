import { ADMIN_NOTIFICATION_TYPES, NotificationsService } from './notifications.service';

/** Owner 2026-12-12: the "cancelled order still has a live shipment" banner became a bell notification. */
describe('cancelled order with a live carrier shipment -> admin notification', () => {
  function setup(open: Array<{ omsOrderId: string; omsOrder: { orderNumber: string; company: { name: string } } }>) {
    const stored: Array<Record<string, unknown>> = [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const prisma: any = {
      omsOrderCancellation: { findMany: jest.fn(async () => open) },
      user: { findMany: jest.fn(async () => [{ id: 'a1' }, { id: 'a2' }]) },
      notification: {
        findFirst: jest.fn(async ({ where }: { where: Record<string, unknown> }) =>
          stored.find((n) => n.type === where.type && n.referenceId === where.referenceId) ?? null,
        ),
        createMany: jest.fn(async ({ data }: { data: Array<Record<string, unknown>> }) => {
          stored.push(...data);
          return { count: data.length };
        }),
        findMany: jest.fn(async () => []),
        updateMany: jest.fn(async () => ({ count: 0 })),
      },
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const realtime: any = { emitNotificationCreated: jest.fn(), emitNotificationDeleted: jest.fn(), emitToUser: jest.fn() };
    return { svc: new NotificationsService(prisma, realtime), prisma, stored };
  }

  it('notifies every admin once per open case, with the order number in the text', async () => {
    const { svc, prisma, stored } = setup([
      { omsOrderId: 'o-1', omsOrder: { orderNumber: 'OMS-2026-00001', company: { name: 'Acme' } } },
    ]);
    expect(await svc.notifyAdminsCancelledLiveShipments()).toBe(2);
    expect(stored[0]).toMatchObject({
      type: ADMIN_NOTIFICATION_TYPES.omsCancelledLiveShipment,
      referenceType: 'oms_order',
      referenceId: 'o-1',
      body: 'Acme: order OMS-2026-00001 was cancelled but its carrier shipment is still live.',
    });
    expect(prisma.omsOrderCancellation.findMany.mock.calls[0][0].where).toEqual({
      liveShipment: true,
      shipmentReviewedAt: null,
      revertedAt: null,
    });
    // a second sweep (another cancel, a restart) adds nothing
    expect(await svc.notifyAdminsCancelledLiveShipments()).toBe(0);
    expect(stored).toHaveLength(2);
  });

  it('marks it read when the shipment is handled or the cancel is undone', async () => {
    const { svc, prisma } = setup([]);
    prisma.notification.findMany.mockResolvedValueOnce([{ id: 'n1', userId: 'a1' }]);
    await svc.dismissCancelledLiveShipment('o-1');
    expect(prisma.notification.updateMany.mock.calls[0][0].where).toMatchObject({
      referenceId: 'o-1',
      type: ADMIN_NOTIFICATION_TYPES.omsCancelledLiveShipment,
      isRead: false,
    });
  });
});

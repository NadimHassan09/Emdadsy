import { OmsOrderStatus, UserRole, UserStatus } from '@prisma/client';

import { OmsBulkService } from '../oms/oms-bulk.service';
import { ShippingAutoReturnService } from '../shipping/shipping-auto-return.service';
import {
  ADMIN_NOTIFICATION_TYPES,
  NotificationsService,
} from './notifications.service';

describe('M1-10 Admin Notifications (unit)', () => {
  const activeAdmins = [
    { id: '11111111-1111-4111-8111-111111111101', role: UserRole.super_admin },
    { id: '11111111-1111-4111-8111-111111111102', role: UserRole.wh_manager },
    { id: '11111111-1111-4111-8111-111111111103', role: UserRole.wh_operator },
  ];

  let storedNotifications: Array<{
    id: string;
    userId: string;
    type: string;
    title: string;
    body: string;
    referenceType: string | null;
    referenceId: string | null;
    isRead: boolean;
    readAt: Date | null;
    createdAt: Date;
  }>;
  let seq: number;
  let lastUserWhere: unknown;

  function makePrismaMock() {
    storedNotifications = [];
    seq = 1;
    lastUserWhere = null;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db: any = {
      user: {
        findMany: jest.fn(async (args: { where?: unknown }) => {
          lastUserWhere = args?.where;
          return activeAdmins.map((u) => ({ id: u.id }));
        }),
      },
      notification: {
        findFirst: jest.fn(async (args: { where: Record<string, unknown> }) => {
          return (
            storedNotifications.find((n) => {
              if (args.where.type && n.type !== args.where.type) return false;
              if (args.where.referenceType && n.referenceType !== args.where.referenceType) {
                return false;
              }
              if (args.where.referenceId && n.referenceId !== args.where.referenceId) {
                return false;
              }
              if (args.where.isRead !== undefined && n.isRead !== args.where.isRead) {
                return false;
              }
              return true;
            }) ?? null
          );
        }),
        createMany: jest.fn(async (args: { data: Array<Record<string, unknown>> }) => {
          for (const row of args.data) {
            storedNotifications.push({
              id: `notif-${seq++}`,
              userId: String(row.userId),
              type: String(row.type),
              title: String(row.title),
              body: String(row.body),
              referenceType: (row.referenceType as string | null) ?? null,
              referenceId: (row.referenceId as string | null) ?? null,
              isRead: false,
              readAt: null,
              createdAt: new Date(),
            });
          }
          return { count: args.data.length };
        }),
        findMany: jest.fn(async (args: { where?: Record<string, unknown> }) => {
          const where = args?.where ?? {};
          return storedNotifications.filter((n) => {
            if (where.type && n.type !== where.type) return false;
            if (where.referenceType && n.referenceType !== where.referenceType) return false;
            if (where.referenceId && n.referenceId !== where.referenceId) return false;
            if (where.isRead !== undefined && n.isRead !== where.isRead) return false;
            return true;
          });
        }),
        updateMany: jest.fn(
          async (args: {
            where: Record<string, unknown>;
            data: { isRead?: boolean; readAt?: Date | null };
          }) => {
            let count = 0;
            for (const n of storedNotifications) {
              if (args.where.type && n.type !== args.where.type) continue;
              if (args.where.referenceType && n.referenceType !== args.where.referenceType) {
                continue;
              }
              if (args.where.referenceId && n.referenceId !== args.where.referenceId) continue;
              if (args.where.isRead !== undefined && n.isRead !== args.where.isRead) continue;
              if (args.data.isRead !== undefined) n.isRead = args.data.isRead;
              if (args.data.readAt !== undefined) n.readAt = args.data.readAt;
              count++;
            }
            return { count };
          },
        ),
      },
      $executeRaw: jest.fn(async () => 1),
      $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(db)),
    };

    return db;
  }

  let prisma: ReturnType<typeof makePrismaMock>;
  let realtime: {
    emitNotificationRead: jest.Mock;
    emitNotificationCreated: jest.Mock;
    emitNotificationDeleted: jest.Mock;
  };
  let service: NotificationsService;

  beforeEach(() => {
    prisma = makePrismaMock();
    realtime = {
      emitNotificationRead: jest.fn(),
      emitNotificationCreated: jest.fn(),
      emitNotificationDeleted: jest.fn(),
    };
    service = new NotificationsService(prisma as never, realtime as never);
  });

  describe('Recipient roles (Owner Answer 3)', () => {
    it('targets ONLY active super_admin, wh_manager, and wh_operator (excludes finance/viewer/client)', async () => {
      await service.notifyAdminsOmsDelivered({
        companyName: 'Acme Trading',
        orderId: 'order-1',
        orderNumber: 'OMS-2026-0001',
      });

      expect(lastUserWhere).toEqual({
        status: UserStatus.active,
        role: {
          in: expect.arrayContaining([
            UserRole.super_admin,
            UserRole.wh_manager,
            UserRole.wh_operator,
          ]),
        },
      });
      const roles = ((lastUserWhere as { role: { in: UserRole[] } }).role.in);
      expect(roles).toHaveLength(3);
      expect(roles).not.toContain(UserRole.finance);
      expect(roles).not.toContain(UserRole.viewer);
      expect(roles).not.toContain(UserRole.inventory_controller);
      expect(roles).not.toContain(UserRole.client_admin);
    });
  });

  describe('Event 1: Delivered (admin_oms_order_delivered)', () => {
    it('creates one notification per active admin and deduplicates replays even after read', async () => {
      const created = await service.notifyAdminsOmsDelivered({
        companyName: 'Acme Trading',
        orderId: 'order-del-1',
        orderNumber: 'OMS-2026-0101',
      });

      expect(created).toBe(activeAdmins.length);
      expect(storedNotifications).toHaveLength(3);
      expect(storedNotifications[0]).toMatchObject({
        type: ADMIN_NOTIFICATION_TYPES.omsOrderDelivered,
        referenceType: 'oms_order',
        referenceId: 'order-del-1',
      });
      expect(realtime.emitNotificationCreated).toHaveBeenCalledTimes(3);

      // Even if an admin already read it, a carrier webhook replay must not duplicate.
      storedNotifications[0].isRead = true;
      const replayed = await service.notifyAdminsOmsDelivered({
        companyName: 'Acme Trading',
        orderId: 'order-del-1',
        orderNumber: 'OMS-2026-0101',
      });

      expect(replayed).toBe(0);
      expect(storedNotifications).toHaveLength(3);
    });

    it('dismisses unread delivered notifications when delivery is reverted without touching other types', async () => {
      await service.notifyAdminsOmsDelivered({
        companyName: 'Acme Trading',
        orderId: 'order-del-2',
        orderNumber: 'OMS-2026-0102',
      });
      await service.notifyAdminsOmsPendingApproval({
        companyName: 'Acme Trading',
        orderId: 'order-del-2',
        orderNumber: 'OMS-2026-0102',
      });

      await service.dismissAdminOrderEventNotification(
        'oms_order',
        'order-del-2',
        ADMIN_NOTIFICATION_TYPES.omsOrderDelivered,
      );

      const deliveredRows = storedNotifications.filter(
        (n) => n.type === ADMIN_NOTIFICATION_TYPES.omsOrderDelivered,
      );
      const pendingRows = storedNotifications.filter(
        (n) => n.type === ADMIN_NOTIFICATION_TYPES.omsPendingApproval,
      );
      expect(deliveredRows.every((n) => n.isRead)).toBe(true);
      expect(pendingRows.every((n) => !n.isRead)).toBe(true);
      expect(realtime.emitNotificationDeleted).toHaveBeenCalledTimes(3);
    });
  });

  describe('Event 2: Returned (admin_oms_order_returned)', () => {
    it('creates one notification per active admin and deduplicates scan/carrier/manual replays', async () => {
      const created = await service.notifyAdminsOmsReturned({
        companyName: 'Acme Trading',
        orderId: 'order-ret-1',
        orderNumber: 'OMS-2026-0201',
      });

      expect(created).toBe(3);
      expect(storedNotifications[0]).toMatchObject({
        type: ADMIN_NOTIFICATION_TYPES.omsOrderReturned,
        referenceType: 'oms_order',
        referenceId: 'order-ret-1',
      });

      const replay = await service.notifyAdminsOmsReturned({
        companyName: 'Acme Trading',
        orderId: 'order-ret-1',
        orderNumber: 'OMS-2026-0201',
      });
      expect(replay).toBe(0);
      expect(storedNotifications).toHaveLength(3);
    });

    it('dismisses unread returned notifications when a confirmed return is reverted/undone', async () => {
      await service.notifyAdminsOmsReturned({
        companyName: 'Acme Trading',
        orderId: 'order-ret-2',
        orderNumber: 'OMS-2026-0202',
      });

      await service.dismissAdminOrderEventNotification(
        'oms_order',
        'order-ret-2',
        ADMIN_NOTIFICATION_TYPES.omsOrderReturned,
      );

      expect(storedNotifications.every((n) => n.isRead)).toBe(true);
      expect(realtime.emitNotificationDeleted).toHaveBeenCalledTimes(3);
    });
  });

  describe('Event 3: New inbound order (admin_inbound_pending_approval)', () => {
    it('is idempotent on repeated calls for the same inbound order', async () => {
      await service.notifyAdminsPendingApproval({
        companyId: 'co-1',
        companyName: 'Acme Trading',
        orderType: 'inbound',
        orderId: 'inb-1',
        orderNumber: 'INB-2026-0001',
      });
      await service.notifyAdminsPendingApproval({
        companyId: 'co-1',
        companyName: 'Acme Trading',
        orderType: 'inbound',
        orderId: 'inb-1',
        orderNumber: 'INB-2026-0001',
      });

      expect(storedNotifications).toHaveLength(3);
      expect(storedNotifications[0]).toMatchObject({
        type: 'admin_inbound_pending_approval',
        referenceType: 'inbound_order',
        referenceId: 'inb-1',
      });
    });
  });

  describe('Event 4: OMS orders needing approval (admin_oms_pending_approval)', () => {
    it('creates one notification per order per admin, deduplicates, and dismisses on approve/reject/cancel', async () => {
      await service.notifyAdminsOmsPendingApproval({
        companyName: 'Acme Trading',
        orderId: 'order-appr-1',
        orderNumber: 'OMS-2026-0301',
      });
      await service.notifyAdminsOmsPendingApproval({
        companyName: 'Acme Trading',
        orderId: 'order-appr-1',
        orderNumber: 'OMS-2026-0301',
      });
      expect(storedNotifications).toHaveLength(3);

      await service.dismissPendingAdminNotifications('oms_order', 'order-appr-1');
      expect(storedNotifications.every((n) => n.isRead)).toBe(true);
      expect(realtime.emitNotificationDeleted).toHaveBeenCalledTimes(3);
    });

    it('re-notifies on revertCancel when allowRenotifyIfAllRead is true and all prior alerts were dismissed', async () => {
      await service.notifyAdminsOmsPendingApproval({
        companyName: 'Acme Trading',
        orderId: 'order-appr-2',
        orderNumber: 'OMS-2026-0302',
      });
      await service.dismissPendingAdminNotifications('oms_order', 'order-appr-2');

      const renotified = await service.notifyAdminsOmsPendingApproval(
        {
          companyName: 'Acme Trading',
          orderId: 'order-appr-2',
          orderNumber: 'OMS-2026-0302',
        },
        { allowRenotifyIfAllRead: true },
      );

      expect(renotified).toBe(3);
      expect(storedNotifications.filter((n) => !n.isRead)).toHaveLength(3);
    });
  });

  describe('Service hook coverage (bulk fast path & return_pending_receipt guard)', () => {
    it('OmsBulkService.confirmBulk fast path notifies once per flipped waiting_for_confirmation order', async () => {
      const notifySpy = jest.fn(async () => 3);
      const mockNotifications = {
        notifyAdminsOmsPendingApproval: notifySpy,
      };
      const ordersMock = {
        confirm: jest.fn(),
        findById: jest.fn(),
      };
      const fastPathRows = [
        {
          id: 'o-1',
          orderNumber: 'OMS-1',
          companyId: 'co-1',
          company: { name: 'Acme' },
        },
        {
          id: 'o-2',
          orderNumber: 'OMS-2',
          companyId: 'co-1',
          company: { name: 'Acme' },
        },
      ];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const bulkPrisma: any = {
        omsOrder: {
          findMany: jest.fn(async () => fastPathRows),
          updateMany: jest.fn(async () => ({ count: 2 })),
        },
        omsOrderEvent: {
          createMany: jest.fn(async () => ({ count: 2 })),
        },
        $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(bulkPrisma)),
      };

      const bulk = new OmsBulkService(
        ordersMock as never,
        bulkPrisma as never,
        mockNotifications as never,
      );

      const res = await bulk.confirmBulk(
        {
          id: 'u-1',
          email: 'admin@example.com',
          role: 'super_admin',
          companyId: null,
          tenantScope: 'all',
          authorizedCompanyIds: [],
        },
        ['o-1', 'o-2'],
      );

      expect(res.confirmed).toBe(2);
      expect(notifySpy).toHaveBeenCalledTimes(2);
      expect(notifySpy).toHaveBeenCalledWith(
        expect.objectContaining({ orderId: 'o-1', orderNumber: 'OMS-1', companyName: 'Acme' }),
      );
      expect(notifySpy).toHaveBeenCalledWith(
        expect.objectContaining({ orderId: 'o-2', orderNumber: 'OMS-2', companyName: 'Acme' }),
      );
    });

    it('ShippingAutoReturnService.processCarrierReturnEvent does NOT notify when order only reaches return_pending_receipt', async () => {
      const notifyReturnedSpy = jest.fn(async () => 3);
      const mockNotifications = {
        notifyAdminsOmsReturned: notifyReturnedSpy,
        notifyAdminsOmsDelivered: jest.fn(),
        dismissAdminOrderEventNotification: jest.fn(),
      };
      const returnRow = {
        id: 'ret-1',
        returnNumber: 'OR-2026-0001',
        status: 'requested',
        companyId: 'co-1',
        omsOrderId: 'ord-1',
        lines: [{ productId: 'prod-1', quantity: 1 }],
      };
      const shippingPrisma = {
        omsOrder: {
          findUnique: jest.fn(async () => ({
            id: 'ord-1',
            orderNumber: 'OMS-99',
            companyId: 'co-1',
            status: OmsOrderStatus.out_for_delivery,
            company: { name: 'Acme' },
            lines: [{ productId: 'prod-1', requestedQuantity: { sub: () => 1 }, unitPrice: null, specificLotId: null }],
            outboundOrder: { id: 'ob-1', status: 'out_for_delivery', orderNumber: 'OUT-99' },
          })),
          update: jest.fn(async () => ({})),
        },
        omsReturn: {
          findFirst: jest.fn(async () => null),
          create: jest.fn(async () => returnRow),
        },
        omsReturnLine: {
          findMany: jest.fn(async () => []),
        },
        omsOrderEvent: {
          create: jest.fn(async () => ({})),
        },
        user: {
          findFirst: jest.fn(async () => ({ id: 'admin-1', email: 'admin@example.com' })),
        },
        stockReservation: {
          findFirst: jest.fn(async () => ({ location: { warehouseId: 'wh-1' } })),
        },
        warehouse: {
          findFirst: jest.fn(async () => ({ id: 'wh-1' })),
        },
        location: {
          findFirst: jest.fn(async () => ({ id: 'loc-1' })),
        },
      };
      const realtimeMock = {
        emitOmsOrderEvent: jest.fn(),
        emitOmsReturnEvent: jest.fn(),
      };
      const holdMock = {
        activateHold: jest.fn(async () => ({ activated: true, state: 'active', totalQuantity: '1' })),
      };

      const autoReturn = new ShippingAutoReturnService(
        shippingPrisma as never,
        realtimeMock as never,
        {} as never,
        {} as never,
        {} as never,
        holdMock as never,
        mockNotifications as never,
      );

      await autoReturn.processCarrierReturnEvent({
        omsOrderId: 'ord-1',
        awb: 'AWB-123',
        stage: 'returning_to_sender',
      });

      expect(notifyReturnedSpy).not.toHaveBeenCalled();
    });
  });
});

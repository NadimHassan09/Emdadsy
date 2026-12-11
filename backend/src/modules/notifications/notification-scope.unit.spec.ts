import { ClientNotificationsService } from '../client-portal/notifications/client-notifications.service';
import { isHiddenNotificationType, visibleNotificationWhere } from './notification-scope';
import { NotificationsService } from './notifications.service';

describe('owner 2026-12-08: order and money notifications', () => {
  it.each([
    'admin_sla_breach_l1',
    'admin_client_product_added',
    'cycle_count_due',
    'cycle_count_assigned',
    'product_needs_measuring',
    'admin_billing_cycle_expiring_30d',
    'client_billing_cycle_expiring_1d',
    'admin_billing_account_suspended',
    'client_billing_account_renewed',
  ])('hides %s', (type) => {
    expect(isHiddenNotificationType(type)).toBe(true);
  });

  it.each([
    'admin_oms_pending_approval',
    'admin_oms_order_delivered',
    'admin_oms_order_returned',
    'admin_oms_delivery_failed',
    'admin_inbound_pending_approval',
    'admin_outbound_pending_approval',
    'oms_follow_up_needed',
    'cod_generation_failed',
    'carrier_event_flagged',
    'finance_missing_value',
    'settlement_issued',
    'settlement_settled',
    'client_billing_invoice_overdue',
    'system_backup_failed',
  ])('keeps %s', (type) => {
    expect(isHiddenNotificationType(type)).toBe(false);
  });

  it('applies the same filter to the list and the unread count in both portals', async () => {
    const findMany = jest.fn(async (_args: unknown) => []);
    const count = jest.fn(async (_args: unknown) => 0);
    const prisma = { notification: { findMany, count } } as never;
    await new NotificationsService(prisma, {} as never).list({ id: 'u1' } as never);
    await new ClientNotificationsService(prisma, {} as never).list({ id: 'u2', companyId: 'c1' } as never);

    const calls = [...findMany.mock.calls, ...count.mock.calls] as unknown as Array<[{ where: object }]>;
    expect(calls).toHaveLength(6);
    for (const [args] of calls) expect(args.where).toMatchObject(visibleNotificationWhere());
  });

  it('tells admins about a failed delivery once per order', async () => {
    const rows: Array<Record<string, unknown>> = [];
    const prisma = {
      omsOrder: { findUnique: jest.fn(async () => ({ orderNumber: 'OMS-1', company: { name: 'Acme' } })) },
      user: { findMany: jest.fn(async () => [{ id: 'a1' }]) },
      notification: {
        findFirst: jest.fn(async () => rows[0] ?? null),
        createMany: jest.fn(async ({ data }: { data: Array<Record<string, unknown>> }) => rows.push(...data)),
        findMany: jest.fn(async () => []),
      },
    };
    const service = new NotificationsService(prisma as never, {} as never);
    expect(await service.notifyAdminsOmsDeliveryFailed('o1')).toBe(1);
    expect(await service.notifyAdminsOmsDeliveryFailed('o1')).toBe(0);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: 'admin_oms_delivery_failed',
      body: 'Acme: order OMS-1 had a failed delivery attempt and needs follow-up.',
    });
  });
});

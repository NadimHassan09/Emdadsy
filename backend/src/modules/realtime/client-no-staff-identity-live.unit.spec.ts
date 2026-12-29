import { auditLogSummaryPayload } from './realtime-activity.payload';
import {
  adjustmentPayload,
  cycleCountDetailPayload,
  cycleCountListItemPayload,
  returnDetailPayload,
  returnListItemPayload,
  transferPayload,
} from './realtime-ops.payload';
import { buildTaskListPayload } from './realtime-task.payload';
import { RealtimeService } from './realtime.service';
import { clientCompanyRoomName, companyRoomName, INTERNAL_MASTER_DATA_ROOM } from './realtime-socket-auth';

/**
 * Privacy: a live message to the client portal never says which staff member did the work, from which address, or
 * what staff wrote for themselves. Staff and clients of one company share the company room.
 * The payloads come from the real builders, so a staff field added to one of them is caught here.
 */
describe('live messages: no staff identity, IP address or internal note for clients', () => {
  const company = '11111111-1111-4111-8111-111111111111';
  const at = new Date('2026-01-02T03:04:05.000Z');
  const staff = { id: 'staff-1', fullName: 'QA Staff Person', displayName: 'QA Staff Person', email: 'qa.staff@example.test' };
  const NOTE = 'QA internal note';
  const STAFF_DATA = /QA Staff Person|qa\.staff@example\.test|staff-1|203\.0\.113\.7|wh_manager|QA internal note/;

  type Sent = { to: string; except?: string; event: string; body: Record<string, any> };

  function setup() {
    const sent: Sent[] = [];
    const io = {
      to: (to: string) => ({
        emit: (event: string, body: never) => void sent.push({ to, event, body }),
        except: (except: string) => ({ emit: (event: string, body: never) => void sent.push({ to, except, event, body }) }),
      }),
    };
    const service = Object.create(RealtimeService.prototype) as RealtimeService;
    Object.assign(service, {
      io, syncMode: { emitLegacy: () => true }, notify: () => undefined, scheduleDashboard: () => undefined, log: { warn: jest.fn(), debug: jest.fn() },
    });
    /** Every message a client socket gets: it is in the company room and in the clients' room. */
    const forClients = () => sent.filter((s) =>
      s.to === clientCompanyRoomName(company) || (s.to === companyRoomName(company) && s.except !== clientCompanyRoomName(company)));
    const forStaff = () => sent.filter((s) => s.to === companyRoomName(company) && s.except === clientCompanyRoomName(company));
    return { service, sent, forClients, forStaff };
  }

  const row = { id: 'x1', companyId: company, warehouseId: 'w1', status: 'open', createdAt: at, updatedAt: at, company: { id: company, name: 'QA Co' }, warehouse: { id: 'w1', code: 'W', name: 'W' } };

  const auditLog = auditLogSummaryPayload({
    id: 'a1', actor_id: staff.id, actor_email: staff.email, actor_name: staff.fullName, actor_role: 'wh_manager',
    company_id: company, action: 'ORDER_UPDATED', resource_type: 'oms_order', resource_id: 'o1', ip_address: '203.0.113.7', created_at: at,
  });

  const count = {
    ...row, source: 'manual', snapshotAt: at, startedAt: at, completedAt: null, assignedWorker: staff, creator: staff, notes: NOTE,
    lines: [{ id: 'l1', productId: 'p1', locationId: 'loc', assignedWorker: staff, counter: staff, countNotes: NOTE }],
  };
  const countEvent = { listItem: cycleCountListItemPayload(count), count: cycleCountDetailPayload(count) };

  const adjustment = adjustmentPayload({
    ...row, reason: NOTE, createdBy: staff.id, approvedBy: staff.id, creator: staff, approver: staff,
    lines: [{ id: 'l1', productId: 'p1', locationId: 'loc', reasonNote: NOTE }],
  });

  const transfer = transferPayload({
    referenceId: 't1', companyId: company, warehouseId: 'w1', productId: 'p1', fromLocationId: 'a', toLocationId: 'b', lotId: null,
    quantity: '1', status: 'completed', ledger: { id: 'g1', operatorId: staff.id, operator: staff },
  });

  const staffOnly: Array<[string, (s: RealtimeService) => void, Record<string, unknown>]> = [
    ['audit_log.created', (s) => s.emitAuditLogCreated(auditLog, company), { auditLog }],
    ['cycle_count.created', (s) => s.emitCycleCountCreated(company, countEvent), countEvent],
    ['cycle_count.updated', (s) => s.emitCycleCountUpdated(company, countEvent), countEvent],
    ['cycle_count.completed', (s) => s.emitCycleCountCompleted(company, countEvent), countEvent],
    ['adjustment.created', (s) => s.emitAdjustmentCreated(company, adjustment), { adjustment }],
    ['adjustment.approved', (s) => s.emitAdjustmentApproved(company, adjustment), { adjustment }],
    ['transfer.created', (s) => s.emitTransferCreated(company, transfer), { transfer }],
    ['transfer.completed', (s) => s.emitTransferCompleted(company, transfer), { transfer }],
  ];

  it.each(staffOnly)('%s: clients get nothing, staff get the same message as before', (event, emit, payload) => {
    const { service, forClients, forStaff } = setup();
    emit(service);
    expect(forClients()).toEqual([]);
    expect(forStaff()).toHaveLength(1);
    expect(forStaff()[0]).toMatchObject({ event, body: { ...payload, companyId: company, at: expect.any(String) } });
    expect(JSON.stringify(forStaff())).toMatch(STAFF_DATA);
  });

  it('audit_log.created still reaches staff who have no company selected', () => {
    const { service, sent } = setup();
    service.emitAuditLogCreated(auditLog, company);
    expect(sent.filter((s) => s.to === INTERNAL_MASTER_DATA_ROOM)).toEqual([
      { to: INTERNAL_MASTER_DATA_ROOM, event: 'audit_log.created', body: { auditLog, at: expect.any(String) } },
    ]);
  });

  it('task.updated: the worker is not sent to clients, staff still see who has the task', async () => {
    const { service, forClients, forStaff } = setup();
    const task = {
      id: 't1', taskType: 'pick', status: 'assigned', workflowInstanceId: 'wf',
      workflowInstance: { id: 'wf', companyId: company, referenceType: 'outbound_order', referenceId: 'o1', warehouseId: 'w1' },
      assignments: [{ worker: { id: staff.id, displayName: staff.displayName, user: { fullName: staff.fullName, email: staff.email } } }],
    };
    const payload = await buildTaskListPayload(
      { warehouseTask: { findUnique: async () => task, findMany: async () => [task] } } as never, 't1');
    service.emitTaskUpdated(company, payload as never);
    expect(forClients()).toEqual([]);
    expect(forStaff()[0].body.task.assignments[0].worker.user).toEqual({ fullName: staff.fullName, email: staff.email });
  });

  it.each(['emitReturnCreated', 'emitReturnUpdated', 'emitReturnConfirmed', 'emitReturnCompleted'] as const)(
    '%s: clients still get the return, without what the inspector wrote',
    (emit) => {
      const { service, forClients, forStaff } = setup();
      const order = {
        ...row, orderNumber: 'QA-R1', clientReference: null, shipmentReference: null, completedAt: null, notes: NOTE,
        lines: [{ id: 'l1', productId: 'p1', lineNumber: 1, expectedQuantity: '2', receivedQuantity: '1', postedQuantity: '0', disposition: null, inspectionNotes: NOTE, product: { sku: 'QA-SKU' } }],
      };
      service[emit](company, { listItem: returnListItemPayload(order as never), return: returnDetailPayload(order) });
      expect(forClients()).toHaveLength(1);
      expect(forClients()[0].body.return).toMatchObject({ orderNumber: 'QA-R1', lines: [{ id: 'l1', expectedQuantity: '2', receivedQuantity: '1' }] });
      expect(JSON.stringify(forClients())).not.toMatch(STAFF_DATA);
      expect(forStaff()[0].body.return).toMatchObject({ notes: NOTE, lines: [{ inspectionNotes: NOTE }] });
    },
  );

  it('events the client portal is about still reach clients', () => {
    const { service, forClients } = setup();
    service.emitOmsOrderEvent(company, { orderId: 'o1', status: 'delivered', event: 'oms.delivered' });
    service.emitInvoiceUpdated(company, { invoiceId: 'i1', companyId: company, status: 'issued' });
    service.emitProductArchived(company, 'p1');
    expect(forClients().map((s) => s.event)).toEqual(['oms.order.event', 'invoice.updated', 'product.archived']);
  });
});

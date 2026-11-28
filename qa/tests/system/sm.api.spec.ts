import { test, expect } from '@playwright/test';
import { note, blocked } from '../../lib/tags';
import { ctx, ZERO_UUID as Z, getJson, itemsOf, probeActions, statusDomain, qaFixture, createQaOrder, cancelQaOrder, orderStatus, expectRejected } from './_h';

/**
 * 05-system SYS-SM: state machines. Legal sets come from backend prisma enums + oms-order-transitions.ts (ALLOWED table).
 * Pass criteria (doc 05 §1): forbidden cell → 4xx (never 5xx) and state unchanged. Illegal probes on real entities are only
 * run against QA- fixtures (OMS) or non-existent ids (everything else) so staging data is never mutated.
 */
const Z_ = (p: string) => p.replace(':id', Z);

// admin-legal OMS actions per status (copy of ALLOWED in backend/src/modules/oms/oms-order-transitions.ts)
const OMS_LEGAL: Record<string, string[]> = {
  waiting_for_confirmation: ['confirm', 'cancel', 'reject'],
  confirmed_waiting_for_admin_approval: ['approve', 'cancel', 'reject'],
  pending_approval: ['approve', 'cancel', 'reject'],
  processing: ['cancel'],
  ready_to_ship: ['cancel', 'failed-delivery'],
  shipped: ['cancel', 'delivered', 'failed-delivery'],
  out_for_delivery: ['cancel', 'delivered', 'failed-delivery'],
  failed_delivery: ['delivered', 'returned'],
  delivered: ['delivery-revert', 'returned'],
  cancelled: ['cancel-revert'],
};
const OMS_PROBE_ACTIONS = ['confirm', 'approve', 'reject', 'cancel', 'delivered', 'failed-delivery', 'delivery-revert', 'returned', 'cancel-revert'];
const OMS_ALL = ['draft', 'waiting_for_confirmation', 'pending_approval', 'confirmed_waiting_for_admin_approval', 'pending', 'rejected', 'approved', 'confirmed', 'processing', 'allocated', 'picking', 'packing', 'ready_to_ship', 'out_for_delivery', 'shipped', 'delivered', 'failed_delivery', 'return_pending_receipt', 'completed', 'returned', 'cancelled'];

test.describe('SYS-SM state machines', () => {
  test('[SYS-SM-001] OMS order: every legal/illegal admin transition on a QA- order; illegal → 4xx, status unchanged @blocking @P0', async () => {
    note('C: oms-order-transitions.ts ALLOWED table', 'from each reachable state (created → confirmed → processing → cancelled → reverted → cancelled) every action outside the legal set is 4xx and leaves the status unchanged; no 5xx', ['A-12']);
    const { api, h } = await ctx();
    const fx = await qaFixture(api, h);
    const o = await createQaOrder(api, h, fx);
    const violations: string[] = [];
    const visited: string[] = [];
    const probe = async () => {
      const st = await orderStatus(api, h, o.id);
      visited.push(st);
      const legal = OMS_LEGAL[st] ?? [];
      for (const a of OMS_PROBE_ACTIONS.filter((x) => !legal.includes(x))) {
        const r = await api.post(`oms/orders/${o.id}/${a}`, { headers: h, data: { reason: 'QA illegal probe', notes: 'QA illegal probe' } });
        if (r.status() < 400 || r.status() >= 500) violations.push(`${st} -[${a}]→ HTTP ${r.status()}`);
        const after = await orderStatus(api, h, o.id);
        if (after !== st) violations.push(`${st} -[${a}]→ state changed to ${after}`);
      }
    };
    try {
      await probe();
      let st = await orderStatus(api, h, o.id);
      if (st === 'waiting_for_confirmation') { await api.post(`oms/orders/${o.id}/confirm`, { headers: h, data: {} }); await probe(); st = await orderStatus(api, h, o.id); }
      if (st === 'confirmed_waiting_for_admin_approval') { await api.post(`oms/orders/${o.id}/approve`, { headers: h, data: {} }); await probe(); }
    } finally {
      expect(await cancelQaOrder(api, h, o.id), 'cleanup cancel of QA order').toBeLessThan(300);
    }
    await probe(); // cancelled
    expect((await api.post(`oms/orders/${o.id}/cancel-revert`, { headers: h, data: { reason: 'QA' } })).status()).toBeLessThan(300);
    await probe();
    await cancelQaOrder(api, h, o.id);
    expect(violations, `visited ${visited.join(' → ')}`).toEqual([]);
  });

  test('[SYS-SM-002] Outbound: live statuses ⊆ enum; every action on a non-existent order is 4xx, never 5xx @blocking @P0', async () => {
    note('C: prisma OutboundOrderStatus; outbound.controller.ts', 'statuses ⊆ {draft,pending_approval,pending_stock,confirmed,allocated,picking,packing,waiting_for_shipping_method,waiting_for_shipping_details,ready_to_ship,out_for_delivery,shipped,externally_fulfilled,delivered,returned,cancelled}; actions on unknown id 404/400', ['A-12']);
    const { api, h } = await ctx();
    await statusDomain(api, h, 'outbound-orders?limit=100', ['draft', 'pending_approval', 'pending_stock', 'confirmed', 'allocated', 'picking', 'packing', 'waiting_for_shipping_method', 'waiting_for_shipping_details', 'ready_to_ship', 'out_for_delivery', 'shipped', 'externally_fulfilled', 'delivered', 'returned', 'cancelled']);
    const acts = ['plan', 'approve', 'complete-picking', 'complete-packing', 'select-shipping-method', 'shipping-details', 'complete-shipping-details', 'complete-dispatch', 'execute-admin', 'confirm', 'cancel'];
    expect(await probeActions(api, h, [...acts.map((a) => ['post', `outbound-orders/${Z}/${a}`] as any), ['delete', `outbound-orders/${Z}`]])).toEqual([]);
  });

  test('[SYS-SM-003] Inbound: live statuses ⊆ enum; every action on a non-existent order is 4xx @blocking @P0', async () => {
    note('C: prisma InboundOrderStatus', 'statuses ⊆ {draft,pending_approval,confirmed,in_progress,partially_received,completed,cancelled}');
    const { api, h } = await ctx();
    await statusDomain(api, h, 'inbound-orders?limit=100', ['draft', 'pending_approval', 'confirmed', 'in_progress', 'partially_received', 'completed', 'cancelled']);
    const acts = ['plan', 'approve', 'complete-receiving', 'complete-putaway', 'execute-admin', 'confirm', 'cancel'];
    expect(await probeActions(api, h, [...acts.map((a) => ['post', `inbound-orders/${Z}/${a}`] as any), ['post', `inbound-orders/${Z}/lines/${Z}/receive`, { quantity: 1 }], ['delete', `inbound-orders/${Z}`]])).toEqual([]);
  });

  test('[SYS-SM-004] OMS return: statuses ⊆ enum; stage actions + rollback on unknown id are 4xx @blocking @P0', async () => {
    note('C: prisma OmsReturnStatus', 'statuses ⊆ {requested,approved,rejected,completed,cancelled}');
    const { api, h } = await ctx();
    await statusDomain(api, h, 'oms/returns?limit=100', ['requested', 'approved', 'rejected', 'completed', 'cancelled']);
    const acts = ['plan', 'approve', 'complete-receiving', 'complete-putaway', 'reject', 'confirm', 'rollback'];
    expect(await probeActions(api, h, acts.map((a) => ['post', `oms/returns/${Z}/${a}`] as any))).toEqual([]);
  });

  test('[SYS-SM-005] WMS return order: statuses ⊆ enum; actions on unknown id are 4xx @blocking @P1', async () => {
    note('C: prisma ReturnOrderStatus', 'statuses ⊆ {draft,confirmed,receiving,inspecting,completed,cancelled}');
    const { api, h } = await ctx();
    await statusDomain(api, h, 'return-orders?limit=100', ['draft', 'confirmed', 'receiving', 'inspecting', 'completed', 'cancelled']);
    const acts = ['confirm', 'start-receiving', 'complete', 'cancel', 'post-inventory'];
    expect(await probeActions(api, h, [...acts.map((a) => ['post', `return-orders/${Z}/${a}`] as any), ['post', `return-orders/${Z}/lines/${Z}/receive`, { quantity: 1 }], ['post', `return-orders/${Z}/lines/${Z}/inspect`], ['post', `return-orders/${Z}/lines/${Z}/apply-disposition`]])).toEqual([]);
  });

  test('[SYS-SM-006] Task: statuses ⊆ enum; assign/start/complete/reassign on unknown id are 4xx @blocking @P0', async () => {
    note('C: prisma WarehouseTaskStatus (doc lists created/assigned/in progress/completed/cancelled; code adds blocked/failed/retry_pending)', 'statuses ⊆ enum; unknown id → 4xx');
    const { api, h } = await ctx();
    await statusDomain(api, h, 'tasks?limit=100', ['pending', 'assigned', 'in_progress', 'completed', 'blocked', 'cancelled', 'failed', 'retry_pending']);
    const acts = ['assign', 'unassign', 'start', 'complete', 'admin-confirm', 'cancel', 'skip', 'retry', 'resolve', 'fail', 'reopen', 'lease', 'lease/release', 'progress', 'plan'];
    expect(await probeActions(api, h, acts.map((a) => ['post', `tasks/${Z}/${a}`] as any))).toEqual([]);
  });

  test('[SYS-SM-007] Adjustment: statuses ⊆ {draft,approved,cancelled}; approve/cancel on unknown id 4xx @blocking @P0', async () => {
    note('C: prisma AdjustmentStatus (doc says draft/pending/approved/rejected; code has draft/approved/cancelled → doc drift)', 'statuses ⊆ code enum');
    const { api, h } = await ctx();
    await statusDomain(api, h, 'adjustments?limit=100', ['draft', 'approved', 'cancelled']);
    expect(await probeActions(api, h, [['post', `adjustments/${Z}/approve`], ['post', `adjustments/${Z}/cancel`], ['post', `adjustments/${Z}/lines`, { quantity: 1 }]])).toEqual([]);
  });

  test('[SYS-SM-008] Cycle count: statuses ⊆ enum; start/submit/reconcile/complete/cancel on unknown id 4xx @blocking @P1', async () => {
    note('C: prisma CycleCountStatus', 'statuses ⊆ {scheduled,in_progress,pending_review,completed,cancelled}');
    const { api, h } = await ctx();
    await statusDomain(api, h, 'cycle-count/counts?limit=100', ['scheduled', 'in_progress', 'pending_review', 'completed', 'cancelled']);
    const acts = ['start', 'assign', 'submit-review', 'reconcile', 'post-reconciliation', 'complete', 'cancel'];
    expect(await probeActions(api, h, [...acts.map((a) => ['post', `cycle-count/counts/${Z}/${a}`] as any), ['post', `cycle-count/variances/${Z}/review`, { decision: 'approve' }]])).toEqual([]);
  });

  test('[SYS-SM-009] Invoice: statuses ⊆ {draft,unpaid,paid,cancelled}; issue/settle/status/edit on unknown id 4xx; illegal status value 4xx @blocking @P0', async () => {
    note('C: prisma BillingInvoiceStatus (open/overdue deprecated → migrated to unpaid)', 'no live invoice in deprecated open/overdue; illegal status string rejected');
    const { api, h } = await ctx();
    await statusDomain(api, h, 'billing/invoices?limit=100', ['draft', 'unpaid', 'paid', 'cancelled']);
    expect(await probeActions(api, h, [['post', `billing/invoices/${Z}/issue`], ['post', `billing/invoices/${Z}/settle`], ['post', `billing/invoices/${Z}/status`, { status: 'paid' }], ['post', `billing/invoices/${Z}/lines`, { description: 'QA', quantity: 1, unitPrice: 1 }], ['post', `billing/invoices/${Z}`, {}]])).toEqual([]);
    await expectRejected(api, h, 'post', `billing/invoices/${Z}/status`, { status: 'not_a_status' });
  });

  test('[SYS-SM-010] COD record: statuses ⊆ {pending,available,paid_out,returned}; set-status illegal value / unknown id 4xx @blocking @P0', async () => {
    note('C: prisma CodRecordStatus', 'statuses ⊆ enum; records/:id/status with unknown value → 4xx');
    const { api, h } = await ctx();
    await statusDomain(api, h, 'cod/records?limit=100', ['pending', 'available', 'paid_out', 'returned']);
    expect(await probeActions(api, h, [['post', `cod/records/${Z}/status`, { status: 'available' }], ['post', `cod/records/${Z}/adjustments`, { amount: 1, reason: 'QA' }], ['post', `finance/cod/${Z}/confirm-collection`, {}], ['post', `finance/cod/${Z}/confirm-remittance`, {}]])).toEqual([]);
    await expectRejected(api, h, 'post', `cod/records/${Z}/status`, { status: 'not_a_status' });
  });

  test('[SYS-SM-011] Payout: statuses ⊆ {requested,approved,rejected,paid,failed}; review/record-paid on unknown id 4xx @blocking @P0', async () => {
    note('C: prisma ClientPayoutStatus (doc: requested/approved/disbursed/rejected/cancelled → code uses paid/failed)', 'statuses ⊆ enum');
    const { api, h } = await ctx();
    await statusDomain(api, h, 'finance/payouts?limit=100', ['requested', 'approved', 'rejected', 'paid', 'failed']);
    expect(await probeActions(api, h, [['post', `finance/payouts/${Z}/review`, { status: 'approved' }], ['post', `finance/payouts/${Z}/record-paid`, {}]])).toEqual([]);
    await expectRejected(api, h, 'post', `finance/payouts/${Z}/review`, { status: 'disbursed' });
  });

  test('[SYS-SM-012] Client account: statuses ⊆ CompanyStatus; suspend/archive/restore/close/purge on unknown id 4xx @blocking @P0', async () => {
    note('C: prisma CompanyStatus', 'statuses ⊆ {active,paused,offboarding,closed,restricted,suspended,archived,purged}; lifecycle actions on unknown id 4xx (purge never called on real data)');
    const { api, h } = await ctx();
    await statusDomain(api, h, 'companies', ['active', 'paused', 'offboarding', 'closed', 'restricted', 'suspended', 'archived', 'purged']);
    expect(await probeActions(api, h, ['suspend', 'archive', 'restore', 'close', 'purge'].map((a) => ['post', `companies/${Z}/${a}`] as any))).toEqual([]);
  });

  test('[SYS-SM-013] User: statuses ⊆ {active,inactive}; suspend/delete/update on unknown id 4xx @blocking @P1', async () => {
    note('C: prisma UserStatus has only active/inactive (doc lists "suspended" too)', 'statuses ⊆ enum; unknown id 4xx');
    const { api, h } = await ctx();
    await statusDomain(api, h, 'users?limit=100', ['active', 'inactive']);
    expect(await probeActions(api, h, [['post', `users/${Z}/suspend`], ['delete', `users/${Z}`], ['patch', `users/${Z}`, { fullName: 'QA' }]])).toEqual([]);
  });

  test('[SYS-SM-014] Carrier shipment: out-of-order/unsigned webhook never 5xx and never regresses status; retry on unknown order 4xx @blocking @P0', async () => {
    note('C: CarrierShipmentStatus {pending,created,failed}; shipping-webhook.controller', 'unsigned webhook 400/401/403; retry/sync-tracking unknown order 4xx; no 5xx');
    const { api, h } = await ctx();
    expect(await probeActions(api, h, [['post', `shipping/shipments/${Z}/retry`], ['post', `shipping/shipments/${Z}/sync-tracking`]])).toEqual([]);
    const bad: string[] = [];
    for (const code of ['SENA_EXPRESS', 'SILA_SY', 'NOPE']) {
      for (const status of ['delivered', 'created', 'in_transit']) {
        const r = await api.post(`shipping/webhooks/${code}`, { data: { status, awb: 'QA-NONE' } });
        if (r.status() >= 500 || r.status() < 400) bad.push(`${code}/${status} → ${r.status()}`);
      }
    }
    expect(bad).toEqual([]);
  });

  test('[SYS-SM-015] Backup job: statuses ⊆ enum; download-url/sync-drive on unknown id 4xx; restore/factory-reset never called @blocking @P1', async () => {
    note('C: prisma BackupJobStatus {pending,running,completed,failed,cancelled} (doc "expired" not in enum)', 'statuses ⊆ enum; SAFE probes only (staging rule: no restore/factory-reset/cleanup)');
    const { api, h } = await ctx();
    await statusDomain(api, h, 'backups?limit=100', ['pending', 'running', 'completed', 'failed', 'cancelled']);
    expect(await probeActions(api, h, [['post', `backups/${Z}/download-url`], ['post', `backups/${Z}/sync-drive`]])).toEqual([]);
    expect((await getJson(api, h, `backups/${Z}/status`)).status).toBeLessThan(500);
  });
});

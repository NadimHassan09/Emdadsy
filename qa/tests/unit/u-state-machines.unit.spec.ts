import { test, expect } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Prisma } from '../../../backend/node_modules/@prisma/client';
import { assertOmsTransition, assertOmsCancelRevert, OMS_TERMINAL_STATUSES, resolveOmsActorRole, type OmsTransitionAction, type OmsTransitionActor } from '../../../backend/src/modules/oms/oms-order-transitions';
import { CLIENT_EDITABLE_OMS_STATUSES, CLIENT_DELETABLE_OMS_STATUSES } from '../../../backend/src/modules/client-portal/oms/client-oms-order-lock';
import { snapshotOnEnteringCancelled, canRevertCancel, resolveOutboundRestoreStatus } from '../../../backend/src/modules/oms/oms-cancel-revert';
import { isOmsOrderDeletable } from '../../../backend/src/modules/oms/oms-order-delete.policy';
import { mapOutboundStatusToOms } from '../../../backend/src/modules/oms/oms-order.mapper';
import { summarizeBatchMembers } from '../../../backend/src/modules/oms/oms-batch-summary';
import { omsBlocksWarehouseExecution } from '../../../backend/src/modules/oms/oms-warehouse-guards';
import { assertOutboundAdminStageAction, nextOutboundAdminAction, outboundRequiresPacking } from '../../../backend/src/modules/outbound/outbound-admin-stages';
import { isOutboundConfirmable, isOutboundPostConfirm } from '../../../backend/src/modules/outbound/outbound-confirm-lock.util';
import { assertInboundAdminStageAction, nextInboundAdminAction } from '../../../backend/src/modules/inbound/inbound-admin-stages';
import { assertReceivingQuantitiesWithinExpected, parseDamagedQtyFromNotes } from '../../../backend/src/modules/warehouse-workflow/receiving-qty.validation';
import { ReturnQuantityValidation } from '../../../backend/src/modules/returns/return-quantity.validation';
import { isOmsReturnEligibleStatus } from '../../../backend/src/modules/oms/oms-return-eligibility';
import { assertOmsReturnAdminStageAction, nextOmsReturnAdminAction } from '../../../backend/src/modules/oms-returns/oms-return-admin-stages';
import { canTransitionTask } from '../../../backend/src/modules/warehouse-workflow/task-transitions';
import { computeRunnableTaskIds } from '../../../backend/src/modules/warehouse-workflow/task-runnable.util';
import { computeCycleCountDiscrepancy, hasCycleCountDiscrepancy } from '../../../backend/src/modules/cycle-count/cycle-count-discrepancy.util';
import { parseActualQuantity } from '../../../backend/src/modules/cycle-count/cycle-count-count-validation.util';
import { LedgerIdempotencyService } from '../../../backend/src/modules/inventory/ledger-idempotency.service';
import { InventoryService } from '../../../backend/src/modules/inventory/inventory.service';
import { validateImportRecipientPhone, parseImportMdYDate, validateImportOrderNumber } from '../../../backend/src/modules/client-portal/order-import/oms-client-import.validation';
import { stockHealthStatus, normalizeThreshold } from '../../../frontend/src/lib/stock-health';
import { note, blocked } from '../../lib/tags';

const SRC = path.resolve(__dirname, '../../../backend/src');
const read = (rel: string) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);

function tryT(from: any, action: OmsTransitionAction, actor: OmsTransitionActor): string | null {
  try { return assertOmsTransition(from, action, actor); } catch { return null; }
}

test.describe('UT OMS / outbound / inbound / returns state machines (2.3)', () => {
  test('[UT-OMS-001] OMS status machine: allowed edges reach the expected status, forbidden edges are rejected @blocking @P0', () => {
    note('C: oms-order-transitions.ts + plan 2.3 lifecycle', 'every plan edge allowed with the exact next status; terminal states have no outgoing edge except documented recoveries; client cannot approve/ship/deliver');
    const allowed: Array<[string, OmsTransitionAction, OmsTransitionActor, string]> = [
      ['waiting_for_confirmation', 'client_confirm', 'client', 'confirmed_waiting_for_admin_approval'],
      ['waiting_for_confirmation', 'admin_confirm', 'admin', 'confirmed_waiting_for_admin_approval'],
      ['confirmed_waiting_for_admin_approval', 'admin_approve', 'admin', 'processing'],
      ['processing', 'cancel', 'admin', 'cancelled'],
      ['ready_to_ship', 'cancel', 'admin', 'cancelled'],
      ['out_for_delivery', 'mark_delivered', 'admin', 'delivered'],
      ['shipped', 'mark_delivered', 'admin', 'delivered'],
      ['shipped', 'failed_delivery', 'admin', 'failed_delivery'],
      ['ready_to_ship', 'failed_delivery', 'admin', 'failed_delivery'],
      ['failed_delivery', 'mark_returned', 'system', 'return_pending_receipt'],
      ['delivered', 'mark_returned', 'admin', 'return_pending_receipt'],
      ['return_pending_receipt', 'mark_returned', 'system', 'returned'],
      ['failed_delivery', 'resume_shipping', 'admin', 'out_for_delivery'],
      ['delivered', 'delivery_revert', 'admin', 'shipped'],
    ];
    for (const [from, action, actor, to] of allowed) expect(tryT(from, action, actor), `${from} ${action}/${actor}`).toBe(to);
    const forbidden: Array<[string, OmsTransitionAction, OmsTransitionActor]> = [
      ['waiting_for_confirmation', 'admin_approve', 'admin'],        // must be confirmed first
      ['confirmed_waiting_for_admin_approval', 'admin_approve', 'client'],
      ['processing', 'cancel', 'client'],                            // client cannot cancel after approval
      ['shipped', 'cancel', 'client'],
      ['delivered', 'cancel', 'admin'],                              // delivered cannot be cancelled
      ['returned', 'cancel', 'admin'],
      ['cancelled', 'cancel', 'admin'],
      ['cancelled', 'admin_approve', 'admin'],
      ['processing', 'mark_delivered', 'admin'],                     // cannot skip shipping
      ['shipped', 'mark_delivered', 'client'],
      ['delivered', 'failed_delivery', 'admin'],
      ['returned', 'mark_returned', 'admin'],
    ];
    for (const [from, action, actor] of forbidden) expect(tryT(from, action, actor), `forbidden ${from} ${action}/${actor}`).toBeNull();
    expect(() => assertOmsCancelRevert('processing' as any, 'admin')).toThrow();
    expect(() => assertOmsCancelRevert('cancelled' as any, 'admin')).not.toThrow();
    for (const s of ['cancelled', 'delivered', 'returned', 'rejected', 'completed', 'failed_delivery', 'return_pending_receipt']) expect(OMS_TERMINAL_STATUSES.has(s as any), s).toBe(true);
    expect(resolveOmsActorRole('client_staff')).toBe('client');
    expect(resolveOmsActorRole('operator')).toBe('admin');
  });

  test('[UT-OMS-002] edit rules: client edits only before EMDAD approval; delete only while unconfirmed @blocking @P1', () => {
    note('C: client-oms-order-lock.ts + B8', 'client editable: draft, waiting_for_confirmation, pending_approval, confirmed_waiting_for_admin_approval; deletable: draft, waiting_for_confirmation', ['field-level editability per status and the super_admin "local only" flag live in the services (IT/E2E)']);
    expect([...CLIENT_EDITABLE_OMS_STATUSES].sort()).toEqual(['draft', 'waiting_for_confirmation']); // D-03 / E2E-CLI-005: client edits only BEFORE the client confirms
    expect([...CLIENT_DELETABLE_OMS_STATUSES].sort()).toEqual(['draft', 'waiting_for_confirmation']);
    for (const s of ['processing', 'ready_to_ship', 'shipped', 'delivered', 'cancelled']) expect(CLIENT_EDITABLE_OMS_STATUSES.has(s), s).toBe(false);
    for (const s of ['shipped', 'out_for_delivery', 'delivered', 'cancelled', 'returned']) expect(omsBlocksWarehouseExecution(s), s).toBe(true);
    expect(omsBlocksWarehouseExecution('processing')).toBe(false);
  });

  test('[UT-OMS-003] cancel: allowed only pre-delivery; snapshot enables restore; only cancelled orders deletable @blocking @P0', () => {
    note('C: oms-cancel-revert.ts, oms-order-delete.policy.ts, transitions', 'admin cancel from processing..out_for_delivery; client cancel only before approval; snapshot keeps previous OMS+outbound status; delete only when cancelled', ['reservation release / COD void / fee reversal need DB (IT)']);
    for (const s of ['draft', 'waiting_for_confirmation', 'confirmed_waiting_for_admin_approval', 'processing', 'allocated', 'picking', 'packing', 'ready_to_ship', 'shipped', 'out_for_delivery']) expect(tryT(s, 'cancel', 'admin'), `admin cancel ${s}`).toBe('cancelled');
    for (const s of ['waiting_for_confirmation', 'confirmed_waiting_for_admin_approval']) expect(tryT(s, 'cancel', 'client'), `client cancel ${s}`).toBe('cancelled');
    for (const s of ['processing', 'ready_to_ship', 'shipped']) expect(tryT(s, 'cancel', 'client'), `client cancel ${s}`).toBeNull();
    expect(snapshotOnEnteringCancelled('processing' as any, 'picking' as any)).toEqual({ cancelledFromStatus: 'processing', cancelledFromOutboundStatus: 'picking' });
    expect(snapshotOnEnteringCancelled('processing' as any, 'cancelled' as any).cancelledFromOutboundStatus).toBeNull();
    expect(canRevertCancel({ orderStatus: 'cancelled' as any, restoreTo: 'processing' as any, actor: 'client' })).toBe(false);
    expect(canRevertCancel({ orderStatus: 'cancelled' as any, restoreTo: 'processing' as any, actor: 'admin' })).toBe(true);
    expect(canRevertCancel({ orderStatus: 'cancelled' as any, restoreTo: 'waiting_for_confirmation' as any, actor: 'client' })).toBe(true);
    expect(resolveOutboundRestoreStatus({ outboundCancelledAt: null, hasActiveReservations: true })).toBe('allocated');
    expect(isOmsOrderDeletable('cancelled')).toBe(true);
    for (const s of ['processing', 'delivered', 'completed', 'shipped']) expect(isOmsOrderDeletable(s), s).toBe(false);
  });

  test('[UT-OMS-004] OMS<->outbound sync mapping never auto-delivers (D-048 guard) @blocking @P0', () => {
    note('C: oms-order.mapper.mapOutboundStatusToOms + OmsOutboundSyncService', 'outbound delivered/externally_fulfilled -> null (commercial delivered is controlled); shipped/out_for_delivery -> shipped; ready states -> ready_to_ship; early states -> processing', ['the service class is not imported (@Optional parameter decorator is not transpilable here); rank/no-regress logic is covered by jest in-repo']);
    expect(mapOutboundStatusToOms('delivered')).toBeNull();
    expect(mapOutboundStatusToOms('externally_fulfilled')).toBeNull();
    for (const s of ['draft', 'pending_approval', 'confirmed', 'allocated', 'picking', 'packing']) expect(mapOutboundStatusToOms(s), s).toBe('processing');
    for (const s of ['waiting_for_shipping_method', 'waiting_for_shipping_details', 'ready_to_ship']) expect(mapOutboundStatusToOms(s), s).toBe('ready_to_ship');
    for (const s of ['shipped', 'out_for_delivery']) expect(mapOutboundStatusToOms(s), s).toBe('shipped');
    expect(mapOutboundStatusToOms('cancelled')).toBe('cancelled');
    const src = read('modules/oms/oms-outbound-sync.service.ts');
    expect(src).toMatch(/Never auto-sets OMS delivered/);
    expect(src).toMatch(/toRank < fromRank/);
  });

  test('[UT-OMS-005] OMS batch: membership summary counters and numbering format @blocking @P1', () => {
    note('C: oms-batch-summary.ts + oms-batch.service numbering `BATCH-<n>`', 'counts stay consistent after members change status; issue counted once; empty batch', ['sequence value comes from DB; only format asserted']);
    const members = [
      { status: 'delivered' }, { status: 'out_for_delivery' }, { status: 'failed_delivery' },
      { status: 'processing', issueNote: 'client called' }, { status: 'processing', outboundStatus: 'ready_to_ship' },
    ];
    const s = summarizeBatchMembers(members);
    expect(s.orderCount).toBe(5);
    expect(s.completedCount).toBe(1);
    expect(s.deliveredCount).toBe(1);
    expect(s.issueCount).toBe(2);
    expect(s.pendingCount).toBe(4);
    expect(s.shippedCount).toBe(1);
    expect(s.readyToShipCount).toBeGreaterThanOrEqual(1);
    expect(summarizeBatchMembers([]).stageKind).toBe('empty');
    expect(read('modules/oms/oms-batch.service.ts')).toMatch(/`BATCH-\$\{/);
  });

  test('[UT-OMS-006] OMS import validators: order number, phone, dates (ISO / M/DD/YYYY / DMY when unambiguous / Arabic digits / Excel serial) @blocking @P1', () => {
    note('C: oms-client-import.validation.ts doc comment', 'ISO ok; 11/14/2026 -> 2026-11-14; 14/11/2026 -> 2026-11-14; ambiguous 11/12/2026 -> MDY (template default); DD-MM-YYYY rejected; Excel serial converted; empty rejected', ['A: ambiguous dates default to M/D/Y (documented rule)']);
    const ok = (raw: string) => { const r = parseImportMdYDate(raw, 'Date'); return r.ok ? r.ymd : `ERR:${r.message}`; };
    expect(ok('2026-11-14')).toBe('2026-11-14');
    expect(ok('11/14/2026')).toBe('2026-11-14');
    expect(ok('14/11/2026')).toBe('2026-11-14');
    expect(ok('11/12/2026')).toBe('2026-11-12');
    expect(ok('٢٠٢٦-١١-١٤')).toBe('2026-11-14');
    expect(ok('14-11-2026')).toMatch(/^ERR:/);
    expect(ok('')).toMatch(/^ERR:/);
    expect(ok('31/02/2026')).toMatch(/^ERR:/);
    expect(ok('46340')).toBe('2026-11-14'); // Excel serial
    expect(typeof validateImportRecipientPhone).toBe('function');
    expect(typeof validateImportOrderNumber).toBe('function');
  });

  test('[UT-OUT-001] outbound staged flow: draft->approve->picking->(packing optional)->shipping method/details->dispatch; illegal jumps rejected @blocking @P0', () => {
    note('C: outbound-admin-stages.ts + outbound-confirm-lock.util.ts', 'next admin action per status; packing skipped when not required; approve only from draft/pending_approval/allocated; replays after confirm are post-confirm', ['cancel and worker-mode paths need DB (IT)']);
    expect(nextOutboundAdminAction('draft', true)).toBe('approve');
    expect(nextOutboundAdminAction('picking', true)).toBe('complete_picking');
    expect(nextOutboundAdminAction('packing', true)).toBe('complete_packing');
    expect(nextOutboundAdminAction('packing', false)).toBeNull();
    expect(nextOutboundAdminAction('waiting_for_shipping_method', true)).toBe('select_shipping_method');
    expect(nextOutboundAdminAction('waiting_for_shipping_details', true)).toBe('complete_shipping_details');
    expect(nextOutboundAdminAction('ready_to_ship', true)).toBe('complete_dispatch');
    expect(nextOutboundAdminAction('shipped', true)).toBeNull();
    expect(nextOutboundAdminAction('cancelled', true)).toBeNull();
    expect(outboundRequiresPacking({ requiresPacking: false })).toBe(false);
    expect(outboundRequiresPacking({})).toBe(true);
    expect(() => assertOutboundAdminStageAction('shipped', 'approve', true)).toThrow();
    expect(() => assertOutboundAdminStageAction('draft', 'complete_picking', true)).toThrow();
    expect(() => assertOutboundAdminStageAction('draft', 'approve', true)).not.toThrow();
    expect(() => assertOutboundAdminStageAction('picking', 'complete_picking', true)).not.toThrow();
    for (const s of ['draft', 'pending_approval', 'allocated']) expect(isOutboundConfirmable(s as any), s).toBe(true);
    for (const s of ['confirmed', 'picking', 'packing', 'ready_to_ship', 'shipped']) expect(isOutboundPostConfirm(s as any), s).toBe(true);
    expect(isOutboundConfirmable('shipped' as any)).toBe(false);
  });

  test('[UT-OUT-002] allocation walks stock FEFO (earliest expiry first, NULL expiry last) @blocking @P0', () => {
    note('C: outbound.service FEFO SQL', 'ORDER BY expiry_date IS NULL, expiry_date ASC', ['behavioural allocation (partial, lot-tracked, release on cancel) needs DB (IT-OUT)']);
    const src = read('modules/outbound/outbound.service.ts');
    expect(src).toMatch(/ORDER BY \(l\.expiry_date IS NULL\),\s*l\.expiry_date ASC/);
  });

  test('[UT-INB-001] inbound staged flow: approve from draft/pending only; complete receiving/putaway only while in progress @blocking @P0', () => {
    note('C: inbound-admin-stages.ts', 'draft/pending_approval -> approve; in_progress/partially_received -> receiving then putaway; completed/cancelled -> none', ['GRN number sequence needs DB (UT-ID-001 covers the format)']);
    expect(nextInboundAdminAction('draft')).toBe('approve');
    expect(nextInboundAdminAction('pending_approval')).toBe('approve');
    expect(nextInboundAdminAction('in_progress', 'receiving')).toBe('complete_receiving');
    expect(nextInboundAdminAction('partially_received', 'putaway')).toBe('complete_putaway');
    expect(nextInboundAdminAction('completed')).toBeNull();
    expect(nextInboundAdminAction('cancelled')).toBeNull();
    expect(() => assertInboundAdminStageAction('completed', 'approve')).toThrow();
    expect(() => assertInboundAdminStageAction('draft', 'complete_receiving')).toThrow();
    expect(() => assertInboundAdminStageAction('in_progress', 'complete_receiving')).not.toThrow();
    expect(() => assertInboundAdminStageAction('cancelled', 'complete_putaway')).toThrow();
  });

  test('[UT-INB-002] receiving quantities: over-receipt rejected, short/zero allowed, damaged counted, negatives rejected @blocking @P0', () => {
    note('C: receiving-qty.validation.ts', 'received + damaged must not exceed expected (even with short-close); under-receipt and zero allowed');
    const chk = (expected: number, received: number, damaged = 0, prior = 0) =>
      () => assertReceivingQuantitiesWithinExpected({ expected: D(expected), receivedQty: D(received), damagedQty: D(damaged), priorReceived: D(prior) });
    expect(chk(10, 10)).not.toThrow();
    expect(chk(10, 7)).not.toThrow();
    expect(chk(10, 0)).not.toThrow();
    expect(chk(10, 8, 2)).not.toThrow();
    expect(chk(10, 11)).toThrow();
    expect(chk(10, 8, 3)).toThrow();
    expect(chk(10, 6, 0, 5)).toThrow();   // 5 already posted + 6 > 10
    expect(chk(10, -1)).toThrow();
    expect(chk(10, 1, -1)).toThrow();
    expect(parseDamagedQtyFromNotes('foo damaged:3')).toEqual(D(3));
    expect(parseDamagedQtyFromNotes('damaged:-3').toString()).toBe('0');
  });

  test('[UT-RET-001] return quantity <= shipped - already returned; eligibility and stage separation @blocking @P0', async () => {
    note('C: return-quantity.validation.ts, oms-return-eligibility.ts, oms-return-admin-stages.ts', 'cumulative return > picked rejected; within quota accepted; outbound must be shipped; eligible OMS statuses fixed; approve -> receive -> putaway order enforced');
    const mk = (pickedQuantity: number, already: number, status = 'shipped') => new ReturnQuantityValidation({
      outboundOrder: { findUnique: async () => ({ id: 'ob', status, lines: [{ id: 'l1', productId: 'p1', specificLotId: null, pickedQuantity: D(pickedQuantity), product: { sku: 'QA-SKU' } }] }) },
      returnOrderLine: { findMany: async () => (already ? [{ expectedQuantity: D(already) }] : []) },
      product: { findUnique: async () => ({ sku: 'QA-SKU' }) },
    } as any);
    const line = (qty: number) => [{ productId: 'p1', outboundOrderLineId: 'l1', expectedQuantity: D(qty) }];
    await expect(mk(10, 4).assertWithinShippedLimits('ob', line(6))).resolves.toBeUndefined();
    await expect(mk(10, 4).assertWithinShippedLimits('ob', line(7))).rejects.toThrow(/exceeds shipped quantity/);
    await expect(mk(10, 0).assertWithinShippedLimits('ob', line(0))).rejects.toThrow(/positive/);
    await expect(mk(10, 0, 'picking').assertWithinShippedLimits('ob', line(1))).rejects.toThrow(/shipped/);
    const quota = await mk(10, 4).getOutboundReturnQuota('ob');
    expect(quota.lines[0]).toMatchObject({ shippedQuantity: '10', alreadyReturned: '4', remaining: '6' });
    for (const s of ['delivered', 'shipped', 'out_for_delivery', 'failed_delivery', 'return_pending_receipt']) expect(isOmsReturnEligibleStatus(s), s).toBe(true);
    for (const s of ['processing', 'cancelled', 'waiting_for_confirmation', null]) expect(isOmsReturnEligibleStatus(s as any), String(s)).toBe(false);
    expect(nextOmsReturnAdminAction('requested')).toBe('approve');
    expect(nextOmsReturnAdminAction('approved', { status: 'receiving', hasUnreceivedQty: true, hasUnpostedQty: true })).toBe('complete_receiving');
    expect(nextOmsReturnAdminAction('approved', { status: 'receiving', hasUnreceivedQty: false, hasUnpostedQty: true })).toBe('complete_putaway');
    expect(() => assertOmsReturnAdminStageAction('requested', 'complete_receiving')).toThrow();
    expect(() => assertOmsReturnAdminStageAction('completed', 'approve')).toThrow();
  });

  test('[UT-TSK-001] warehouse task machine: legal edges only, terminal states closed, front-of-DAG tasks runnable @blocking @P0', () => {
    note('C: task-transitions.ts + task-runnable.util.ts', 'completed/cancelled cannot restart; cannot complete twice; blocked only returns to in_progress; only the first unfinished group is runnable', ['inventory effects exactly-once is DB-level (IT-TSK); task-timing is frontend (UT-FE-006)']);
    const ok: Array<[string, string]> = [['pending', 'assigned'], ['pending', 'in_progress'], ['assigned', 'in_progress'], ['in_progress', 'completed'], ['in_progress', 'blocked'], ['blocked', 'in_progress'], ['failed', 'pending'], ['retry_pending', 'in_progress']];
    for (const [a, b] of ok) expect(canTransitionTask(a as any, b as any), `${a}->${b}`).toBe(true);
    const bad: Array<[string, string]> = [['completed', 'in_progress'], ['completed', 'completed'], ['completed', 'pending'], ['cancelled', 'pending'], ['cancelled', 'in_progress'], ['pending', 'completed'], ['blocked', 'completed'], ['assigned', 'completed']];
    for (const [a, b] of bad) expect(canTransitionTask(a as any, b as any), `${a}->${b}`).toBe(false);
    const tasks: any[] = [
      { id: 'r1', taskType: 'receiving', status: 'in_progress' },
      { id: 'p1', taskType: 'putaway', status: 'pending' },
    ];
    const run = computeRunnableTaskIds(tasks, 'inbound_order');
    expect([...run]).toEqual(['r1']);
    tasks[0].status = 'completed';
    expect([...computeRunnableTaskIds(tasks, 'inbound_order')]).toEqual(['p1']);
  });

  test('[UT-CYC-001] cycle count: discrepancy = actual - expected, parse rules, caps @blocking @P1', () => {
    note('C: cycle-count-discrepancy.util.ts + cycle-count-count-validation.util.ts', 'variance exact decimal; zero variance = no discrepancy; negative/NaN/empty/huge rejected', ['schedule due calc and approve->adjustment are service/DB (IT-CYC)']);
    expect(computeCycleCountDiscrepancy(D('10'), D('8.5')).toString()).toBe('-1.5');
    expect(hasCycleCountDiscrepancy(computeCycleCountDiscrepancy(D(5), D(5)))).toBe(false);
    expect(hasCycleCountDiscrepancy(computeCycleCountDiscrepancy(D(5), D(6)))).toBe(true);
    expect(parseActualQuantity(' 12.5 ').toString()).toBe('12.5');
    for (const bad of ['', '  ', 'abc', '-1', '1e30', 'NaN', 'Infinity']) expect(() => parseActualQuantity(bad), JSON.stringify(bad)).toThrow();
  });
});

test.describe('UT inventory & ledger (2.4)', () => {
  test('[UT-LED-001] ledger appendIfAbsent: same idempotency key twice -> one row, second returns existing @blocking @P0', async () => {
    note('C: ledger-idempotency.service.ts', 'first call inserted:true; second returns same ledgerId inserted:false and creates nothing');
    const rows = new Map<string, string>();
    let creates = 0;
    const tx: any = {
      ledgerIdempotency: { findUnique: async ({ where }: any) => (rows.has(where.idempotencyKey) ? { ledgerId: rows.get(where.idempotencyKey) } : null), create: async ({ data }: any) => { rows.set(data.idempotencyKey, data.ledgerId); } },
      inventoryLedger: { create: async () => { creates += 1; return { id: `led-${creates}` }; } },
    };
    const svc = new LedgerIdempotencyService({} as any);
    const a = await svc.appendIfAbsent(tx, 'k1', {} as any);
    const b = await svc.appendIfAbsent(tx, 'k1', {} as any);
    expect(a).toEqual({ ledgerId: 'led-1', inserted: true });
    expect(b).toEqual({ ledgerId: 'led-1', inserted: false });
    expect(creates).toBe(1);
  });

  test('[UT-LED-002] ledger is append-only: no update/delete route is exposed @blocking @P0', () => {
    note('C: inventory.controller.ts', 'no @Put/@Patch/@Delete bound to a ledger path', ['DB trigger/guard is IT (03)']);
    const src = read('modules/inventory/inventory.controller.ts');
    const mutating = [...src.matchAll(/@(Put|Patch|Delete)\(([^)]*)\)/g)].map((m) => m[2]);
    expect(mutating.filter((p) => /ledger/i.test(p)), 'mutating ledger routes').toEqual([]);
    expect(src).toMatch(/ledger/i);
  });

  test('[UT-INV-001] availability = on-hand - reserved; never negative in the reported figure @blocking @P0', async () => {
    note('C: inventory.service.availability', 'available comes from currentStock aggregate; this order\'s own soft-hold credited back; expected returns reported separately');
    const build = (onHand: number, reserved: number, available: number, own = 0) => new InventoryService(
      { currentStock: { aggregate: async () => ({ _sum: { quantityOnHand: D(onHand), quantityReserved: D(reserved), quantityAvailable: D(available) } }) }, outboundOrder: { findFirst: async () => ({ id: 'ob' }) }, stockReservation: { aggregate: async () => ({ _sum: { quantity: D(own) } }) } } as any,
      {} as any, { resolveWriteCompanyId: () => 'co' } as any, {} as any, {} as any, { expectedQuantityForProduct: async () => D(0) } as any);
    const r = await build(100, 20, 80).availability({} as any, 'p', 'co');
    expect(r.available).toBe('80');
    const own = await build(50, 50, 0, 50).availability({} as any, 'p', 'co', 'ob');
    expect(Number(own.available)).toBe(50);
    const none = await build(0, 0, 0).availability({} as any, 'p', 'co');
    expect(Number(none.available)).toBeGreaterThanOrEqual(0);
  });

  test('[UT-INV-002] reservation: reserve > available -> error; concurrent reserve is serialised @blocking @P0', () => {
    note('C: needs DB row locks', 'InsufficientStockException; concurrent reserve cannot oversell', ['no pure function/mockable seam without a Prisma transaction harness; covered by IT-INV and the jest suite']);
    blocked('needs DB: reservation runs inside a Prisma transaction with row locks (covered by IT-INV-*)');
  });

  test('[UT-INV-003] inventory-consistency report: ledger != balance, orphan reservations, negative stock @nonblocking @P1', () => {
    note('C: inventory-consistency.service.ts', 'report lists violations with stable shape', ['service issues ~10 raw SQL checks; not unit-mockable without a DB']);
    blocked('needs DB: consistency checks are raw SQL against current_stock/reservations (IT-INV-003)');
  });

  test('[UT-INV-004] adjustments: approve/reject, decrease below zero blocked, ledger exactly once @blocking @P0', () => {
    note('C: adjustments.service.ts', 'approve posts one ledger row per line; cannot go below zero', ['uses $transaction + withTenantRls + ledger inserts; DB-bound']);
    blocked('needs DB: approve() runs a Prisma transaction with ledger writes (IT-ADJ-*)');
  });

  test('[UT-INV-005] internal transfer: same location rejected; two ledger rows share a reference @blocking @P1', () => {
    note('C: inventory.service transfer', 'source != destination; paired ledger rows', ['DB-bound']);
    const src = read('modules/inventory/inventory.service.ts');
    expect(src, 'transfer must reject same source/destination').toMatch(/same|differ|identical/i);
    blocked('behavioural check needs DB (IT-INV-005); source guard text asserted only');
  });

  test('[UT-INV-006] stock health thresholds: null/0 -> no status; boundaries healthy/low/critical/out @blocking @P1', () => {
    note('C: frontend/src/lib/stock-health.ts (mirrors backend low-stock.util)', 'threshold<=0 -> null; stock<=0 -> out_of_stock; stock>=t healthy; <50% critical; else low_stock');
    expect(stockHealthStatus(5, null)).toBeNull();
    expect(stockHealthStatus(5, 0)).toBeNull();
    expect(stockHealthStatus(5, -3)).toBeNull();
    expect(stockHealthStatus(0, 10)).toBe('out_of_stock');
    expect(stockHealthStatus(-2, 10)).toBe('out_of_stock');
    expect(stockHealthStatus(10, 10)).toBe('healthy');
    expect(stockHealthStatus(11, 10)).toBe('healthy');
    expect(stockHealthStatus(4, 10)).toBe('critical');
    expect(stockHealthStatus(5, 10)).toBe('low_stock');
    expect(stockHealthStatus(9, 10)).toBe('low_stock');
    expect(normalizeThreshold('7.9')).toBe(7);
    expect(normalizeThreshold('x')).toBe(0);
  });
});

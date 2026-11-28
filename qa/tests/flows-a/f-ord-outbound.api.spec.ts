import { test, expect } from '@playwright/test';
import { itemsOf } from '../../lib/api';
import { note } from '../../lib/tags';
import {
  ctxFor, qaLayout, qaProduct, ok, get, post, errOf, num, availability, ledgerFor, tasksFor, taskWithPayload, isOpen, waitFor,
  completeBodyFor, createOutboundBody, stockUp, type Ctx, type Layout,
} from './_fx';

/**
 * E2E-ORD-010..012 — outbound flows (API-driven). Oracle D F05/F06/F25 (handover docs) + C (outbound-admin-stages).
 * Shipping method is MANUAL (own/company transport) so no carrier API is touched; live carriers are never used here.
 */
test.describe.configure({ timeout: 150_000 });
let c: Ctx; let L: Layout;
async function ensure(sku: string) {
  if (!c) c = await ctxFor('SUPERADMIN');
  if (!L) L = await qaLayout(c);
  return qaProduct(c, L.companyId, sku);
}
const statusOf = async (id: string) => ok(await get(c, `outbound-orders/${id}`), 'outbound detail').status as string;

test.describe.serial('E2E-ORD-010 outbound admin-executed end to end', () => {
  test('[E2E-ORD-010] outbound create → approve (reserve) → pick → pack → shipping details (manual) → dispatch; ledger out once; DN PDF @blocking @P0', async () => {
    note('D F05 (outbound admin stages)', 'approve reserves 2 units (reserved +2, on-hand unchanged); dispatch posts the out movement once (on-hand −2, reserved back); status shipped; DN generated as PDF',
      ['A-17 manual (own transport) shipping method; no carrier call']);
    const P = await ensure('QA-FLOW-OUT');
    const have = (await availability(c, P.id, L.companyId)).available;
    if (have < 2) await stockUp(c, L, P.id, 2 - have + 3);
    const b0 = await availability(c, P.id, L.companyId);
    const o = ok(await post(c, 'outbound-orders', createOutboundBody(L, P.id, 2)), 'create outbound');
    const id = o.id; const seen = [o.status];
    ok(await post(c, `outbound-orders/${id}/approve`), 'approve'); seen.push(await statusOf(id));
    const b1 = await availability(c, P.id, L.companyId);
    expect(b1.reserved - b0.reserved, 'reservation on approve').toBe(2);
    expect(b1.onHand, 'on-hand unchanged by reservation').toBe(b0.onHand);
    ok(await post(c, `outbound-orders/${id}/complete-picking`), 'complete-picking'); seen.push(await statusOf(id));
    ok(await post(c, `outbound-orders/${id}/complete-packing`), 'complete-packing'); seen.push(await statusOf(id));
    ok(await post(c, `outbound-orders/${id}/select-shipping-method`, { shippingMethod: 'manual', shippingPayer: 'sender' }), 'select-shipping-method (manual / own transport)'); seen.push(await statusOf(id));
    ok(await post(c, `outbound-orders/${id}/complete-shipping-details`), 'complete-shipping-details (manual)'); seen.push(await statusOf(id));
    expect(seen[seen.length - 1], `status path ${seen.join('→')}`).toBe('ready_to_ship');
    ok(await post(c, `outbound-orders/${id}/complete-dispatch`), 'complete-dispatch'); seen.push(await statusOf(id));
    expect(['shipped', 'out_for_delivery', 'delivered'], `final status path ${seen.join('→')}`).toContain(seen[seen.length - 1]);
    const b2 = await availability(c, P.id, L.companyId);
    expect(b0.onHand - b2.onHand, 'on-hand −2 after dispatch').toBe(2);
    expect(b2.reserved, 'reservation released after dispatch').toBe(b0.reserved);
    const out = (await ledgerFor(c, P.id, L.companyId, id)).filter((r) => /outbound_pick|transit_out|outbound/.test(JSON.stringify(r)));
    expect(out.length, 'out ledger rows for this order').toBe(1);
    const disp = (await tasksFor(c, id)).find((t) => String(t.taskType) === 'dispatch');
    expect(disp, 'dispatch task exists').toBeTruthy();
    const dn = ok(await post(c, `documents/dn/${disp.id}?lang=en`), 'generate DN');
    const docId = dn?.id ?? dn?.documentId ?? dn?.document?.id;
    expect(docId, 'DN document id').toBeTruthy();
    const f = await c.api.get(`documents/${docId}/file`, { headers: c.h });
    expect((await f.body()).subarray(0, 4).toString(), 'DN is a PDF').toBe('%PDF');
  });
});

test.describe.serial('E2E-ORD-011 outbound executed by workers', () => {
  test('[E2E-ORD-011] workers-mode outbound: confirm → pick task → pack task → shipping/dispatch tasks run by operator @blocking @P0', async () => {
    note('D F06 (task chain)', 'confirm creates the pick task; after each completion the next task appears (pack, shipping_details, dispatch); order ends shipped with on-hand −1',
      ['A-12 operator may start/complete assigned tasks']);
    const P = await ensure('QA-FLOW-OUT');
    const operator = await ctxFor('OPERATOR');
    const have = (await availability(c, P.id, L.companyId)).available;
    if (have < 1) await stockUp(c, L, P.id, 4);
    const b0 = await availability(c, P.id, L.companyId);
    const o = ok(await post(c, 'outbound-orders', createOutboundBody(L, P.id, 1, { executionMode: 'workers' })), 'create workers outbound');
    ok(await post(c, `outbound-orders/${o.id}/confirm`, { warehouseId: L.warehouseId }), 'confirm');
    const me = ok(await get(operator, 'auth/me'), 'operator me'); const operatorId = me.workerId ?? me.worker?.id;
    const order = ok(await get(c, `outbound-orders/${o.id}`), 'detail');
    const lineId = order.lines[0].id;
    const chain: string[] = [];
    for (let i = 0; i < 10; i++) {
      // after packing the order waits for the admin to choose the shipping method (manual = own transport, no carrier call)
      if (await statusOf(o.id) === 'waiting_for_shipping_method') ok(await post(c, `outbound-orders/${o.id}/select-shipping-method`, { shippingMethod: 'manual', shippingPayer: 'sender' }), 'select-shipping-method (manual)');
      if (await statusOf(o.id) === 'waiting_for_shipping_details') ok(await post(c, `outbound-orders/${o.id}/complete-shipping-details`), 'admin complete-shipping-details (no worker task for this step)');
      const open = (await waitFor(() => tasksFor(c, o.id), (t) => t.some(isOpen), 6000)).filter(isOpen);
      if (!open.length) break;
      const runnable = open.find((t) => ['pick', 'pack', 'shipping_details', 'dispatch'].includes(String(t.taskType)));
      if (!runnable) break;
      chain.push(String(runnable.taskType));
      ok(await post(c, `tasks/${runnable.id}/assign`, { workerId: operatorId }), `assign ${runnable.taskType}`);
      ok(await post(operator, `tasks/${runnable.id}/start`, { workerId: operatorId }), `operator start ${runnable.taskType}`);
      // Reservations (FEFO slices) exist only after start, so the completion body is built from the started task.
      let body = completeBodyFor(await taskWithPayload(c, runnable), L);
      if (runnable.taskType === 'dispatch') body = { task_type: 'dispatch', lines: [{ outbound_order_line_id: lineId, ship_qty: '1' }] };
      if (runnable.taskType === 'shipping_details') body = { task_type: 'shipping_details', shippingPayer: 'sender' };
      ok(await post(operator, `tasks/${runnable.id}/complete`, body), `operator complete ${runnable.taskType}`);
    }
    expect(chain[0], `task chain ${chain.join('→')}`).toBe('pick');
    expect(chain, 'chain contains pack and dispatch').toEqual(expect.arrayContaining(['pack', 'dispatch']));
    const st = await statusOf(o.id);
    expect(['shipped', 'out_for_delivery', 'delivered', 'ready_to_ship'], `final status ${st}`).toContain(st);
    expect((await availability(c, P.id, L.companyId)).onHand, 'on-hand −1').toBe(b0.onHand - 1);
  });
});

test.describe.serial('E2E-ORD-012 insufficient / reserved stock', () => {
  test('[E2E-ORD-012] order above available is refused or held; two orders competing for the last unit never oversell and never make stock negative @blocking @P0', async () => {
    note('D F25 (no negative stock / no oversell)', 'qty > available → refused or pending_stock (never allocated); two concurrent approvals for the last unit: reserved ≤ on-hand, available ≥ 0, at most one order allocated',
      ['A-18 pending_stock is an acceptable outcome for unavailable stock']);
    const P = await ensure('QA-FLOW-RACE');
    const av0 = (await availability(c, P.id, L.companyId)).available;
    if (av0 < 1) await stockUp(c, L, P.id, 1);
    const av = (await availability(c, P.id, L.companyId)).available;
    // (a) more than available
    const big = await post(c, 'outbound-orders', createOutboundBody(L, P.id, av + 1000));
    let bigId: string | undefined;
    if (big.status < 300) {
      bigId = big.data.id;
      const ap = await post(c, `outbound-orders/${bigId}/approve`);
      const st = await statusOf(bigId!);
      expect(ap.status >= 400 || ['pending_stock', 'draft', 'pending_approval'].includes(st), `over-available order must not allocate (approve -> ${errOf(ap)}, status ${st})`).toBeTruthy();
    } else expect(big.status, `create refused: ${errOf(big)}`).toBeLessThan(500);
    // (b) race for everything that is available
    // create may itself refuse (INSUFFICIENT_STOCK) once the first order holds the last unit — that is also "never oversell"
    const mkRes = [await post(c, 'outbound-orders', createOutboundBody(L, P.id, av)), await post(c, 'outbound-orders', createOutboundBody(L, P.id, av))];
    for (const r of mkRes) expect(r.status, `create competing order: ${errOf(r)}`).toBeLessThan(500);
    const made = mkRes.filter((r) => r.status < 300).map((r) => r.data);
    const rs = await Promise.all(made.map((o) => post(c, `outbound-orders/${o.id}/approve`)));
    for (const r of rs) expect(r.status, `approve: ${errOf(r)}`).toBeLessThan(500);
    const after = await availability(c, P.id, L.companyId);
    expect(after.available, 'available never negative').toBeGreaterThanOrEqual(0);
    expect(after.reserved, 'reserved never above on-hand').toBeLessThanOrEqual(after.onHand);
    const sts = await Promise.all(made.map((o) => statusOf(o.id)));
    const allocated = sts.filter((x) => ['allocated', 'picking', 'confirmed'].includes(x)).length;
    expect(allocated, `both orders allocated for the same last units (${sts.join('/')})`).toBeLessThanOrEqual(1);
    const a = made[0] ?? { id: '' }, b = made[1] ?? { id: '' };
    // cleanup: cancel everything we created so reservations are released
    for (const id of [...made.map((o) => o.id), bigId].filter(Boolean) as string[]) await post(c, `outbound-orders/${id}/cancel`);
  });
});

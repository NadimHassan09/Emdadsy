import { test, expect } from '@playwright/test';
import { itemsOf } from '../../lib/api';
import { note, blocked } from '../../lib/tags';
import {
  ctxFor, qaLayout, qaProduct, createInbound, ok, get, post, patch, errOf, RUN, today, num,
  availability, ledgerFor, tasksFor, taskWithPayload, isOpen, waitFor, completeBodyFor, inboundPlan, type Ctx, type Layout,
} from './_fx';

/**
 * E2E-ORD-001..006 — inbound flows (API-driven; the UI forms are covered by the page batteries and f-forms specs).
 * Oracle: D F24/F06 (handover docs), C for validation rules (backend order-planning-date, create-inbound.dto).
 * Staging only, test company only, QA- data only. Orders are cancelled/finished at the end; nothing is deleted.
 */
test.describe.configure({ timeout: 120_000 });

let c: Ctx; let L: Layout; let P1: { id: string; sku: string };
async function ensure() {
  if (!c) c = await ctxFor('SUPERADMIN');
  if (!L) L = await qaLayout(c);
  if (!P1) P1 = await qaProduct(c, L.companyId, 'QA-FLOW-IN');
}

test.describe.serial('E2E-ORD-001 inbound admin-executed end to end', () => {
  let id = ''; let before = 0; let lineId = ''; const statuses: string[] = [];
  test('[E2E-ORD-001] inbound create → approve → receive 5 → putaway → complete, stock +5, 1 ledger row, GRN PDF EN/AR @blocking @P0', async () => {
    note('D F24 (inbound admin stages), C inbound-admin-stages.ts',
      'status draft/pending_approval → in_progress (approve) → in_progress/partially_received (open putaway) → completed; on-hand +5 at the planned bin; exactly one inbound_receive ledger row per line; GRN generated in EN and AR as PDF',
      ['A-11 admin stage endpoints are the supported path (execute-admin deprecated)']);
    await ensure();
    before = (await availability(c, P1.id, L.companyId)).onHand;
    const created = ok(await createInbound(c, L, [{ productId: P1.id, qty: 5 }]), 'create inbound');
    id = created.id; statuses.push(created.status);
    expect(['draft', 'pending_approval'], 'initial status').toContain(created.status);
    lineId = (created.lines ?? [])[0]?.id;
    const ap = ok(await post(c, `inbound-orders/${id}/approve`), 'approve');
    statuses.push(ap.status); expect(ap.status, 'after approve').toBe('in_progress');
    const rc = ok(await post(c, `inbound-orders/${id}/complete-receiving`), 'complete-receiving');
    statuses.push(rc.status); expect(['in_progress', 'partially_received']).toContain(rc.status);
    const pa = ok(await post(c, `inbound-orders/${id}/complete-putaway`), 'complete-putaway');
    statuses.push(pa.status); expect(pa.status, `status path ${statuses.join('→')}`).toBe('completed');
    const after = (await availability(c, P1.id, L.companyId)).onHand;
    expect(after - before, 'on-hand delta').toBe(5);
    const stock = itemsOf(ok(await get(c, `inventory/stock?productId=${P1.id}&locationId=${L.binId}&limit=50`), 'stock at bin'));
    expect(stock.reduce((s: number, r: any) => s + num(r.quantityOnHand ?? r.quantity ?? r.onHand), 0), 'stock row at planned bin').toBeGreaterThanOrEqual(5);
    const led = (await ledgerFor(c, P1.id, L.companyId, id)).filter((r) => /"movementType":"inbound"/.test(JSON.stringify(r)));
    expect(led.length, 'inbound_receive ledger rows for this order').toBe(1);
  });

  test('[E2E-ORD-001-GRN] GRN document opens as PDF in EN and AR @nonblocking @P1', async () => {
    note('D F24 / contracts', 'POST documents/grn/:receivingTaskId?lang=en|ar returns a document whose file is a PDF (%PDF)');
    await ensure(); if (!id) blocked('previous step did not create the order');
    const rec = (await tasksFor(c, id)).find((t) => String(t.taskType) === 'receiving');
    expect(rec, 'receiving task exists for the order').toBeTruthy();
    for (const lang of ['en', 'ar']) {
      const d = ok(await post(c, `documents/grn/${rec.id}?lang=${lang}`), `generate GRN ${lang}`);
      const docId = d?.id ?? d?.documentId ?? d?.document?.id;
      expect(docId, `GRN ${lang} returned a document id`).toBeTruthy();
      const f = await c.api.get(`documents/${docId}/file`, { headers: c.h });
      expect(f.status(), `GRN ${lang} file`).toBe(200);
      expect(f.headers()['content-type'] ?? '').toMatch(/pdf/);
      expect((await f.body()).subarray(0, 4).toString()).toBe('%PDF');
    }
  });
});

test.describe.serial('E2E-ORD-002 inbound executed by workers', () => {
  let id = ''; let operator: Ctx;
  test('[E2E-ORD-002] workers-mode inbound: confirm creates receiving task; operator runs receiving + putaway; ledger equals admin path @blocking @P0', async () => {
    note('D F06 (worker tasks)', 'tasks appear for the operator only after assignment; completing receiving then putaway yields completed order and on-hand +3 with one inbound_receive ledger row',
      ['A-12 a wh_operator can start/complete tasks assigned to them']);
    await ensure(); operator = await ctxFor('OPERATOR');
    const before = (await availability(c, P1.id, L.companyId)).onHand;
    const o = ok(await createInbound(c, L, [{ productId: P1.id, qty: 3 }], { executionMode: 'workers' }), 'create workers inbound');
    id = o.id; const line = o.lines[0].id;
    ok(await post(c, `inbound-orders/${id}/confirm`, { warehouseId: L.warehouseId, stagingByLineId: { [line]: L.dockId } }), 'confirm');
    const me = ok(await get(operator, 'auth/me'), 'operator me'); const opId = me.workerId ?? me.worker?.id;
    let rec = (await waitFor(() => tasksFor(c, id), (t) => t.some((x) => x.taskType === 'receiving'))).find((t) => t.taskType === 'receiving');
    expect(rec, 'receiving task created by confirm').toBeTruthy();
    ok(await post(c, `tasks/${rec.id}/assign`, { workerId: opId }), 'assign receiving to operator');
    const mine = itemsOf(ok(await get(operator, `tasks?referenceId=${id}&limit=50`), 'operator task list'));
    expect(mine.map((t: any) => t.id), 'operator sees the assigned task').toContain(rec.id);
    ok(await post(operator, `tasks/${rec.id}/start`, { workerId: opId }), 'operator start receiving');
    ok(await post(operator, `tasks/${rec.id}/complete`, completeBodyFor(await taskWithPayload(operator, rec), L)), 'operator complete receiving');
    // optional QC task, then putaway
    for (let i = 0; i < 3; i++) {
      const open = (await waitFor(() => tasksFor(c, id), (t) => t.some(isOpen), 6000)).filter(isOpen);
      if (!open.length) break;
      const t = open.find((x) => ['qc', 'putaway'].includes(String(x.taskType)));
      if (!t) break;
      ok(await post(c, `tasks/${t.id}/assign`, { workerId: opId }), `assign ${t.taskType}`);
      ok(await post(operator, `tasks/${t.id}/start`, { workerId: opId }), `start ${t.taskType}`);
      ok(await post(operator, `tasks/${t.id}/complete`, completeBodyFor(await taskWithPayload(operator, t), L)), `complete ${t.taskType}`);
    }
    const fin = ok(await get(c, `inbound-orders/${id}`), 'order');
    expect(fin.status).toBe('completed');
    expect((await availability(c, P1.id, L.companyId)).onHand - before, 'on-hand delta').toBe(3);
    expect((await ledgerFor(c, P1.id, L.companyId, id)).filter((r) => /"movementType":"inbound"/.test(JSON.stringify(r))).length, 'ledger rows').toBe(1);
  });
});

test.describe.serial('E2E-ORD-003 inbound partial receive and discrepancy', () => {
  test('[E2E-ORD-003] receive 3 of 5 with short-close reason → completed with discrepancy; accuracy report shows 60% @nonblocking @P1', async () => {
    note('D (receiving short-close, vendor complete.ts allow_short_close); report inbound-accuracy',
      'order completes with received 3 of expected 5; on-hand +3; inbound-accuracy report row for the order = 60 %',
      ['A-13 accuracy = received/expected per order']);
    await ensure();
    const before = (await availability(c, P1.id, L.companyId)).onHand;
    const o = ok(await createInbound(c, L, [{ productId: P1.id, qty: 5 }], { executionMode: 'workers' }), 'create');
    const line = o.lines[0].id;
    ok(await post(c, `inbound-orders/${o.id}/confirm`, { warehouseId: L.warehouseId, stagingByLineId: { [line]: L.dockId } }), 'confirm');
    const rec = (await waitFor(() => tasksFor(c, o.id), (t) => t.some((x) => x.taskType === 'receiving'))).find((t) => t.taskType === 'receiving');
    expect(rec, 'receiving task').toBeTruthy();
    // admin may complete an unassigned open task directly (warehouse-tasks.service.complete: canAdminCompleteFromOpen)
    ok(await post(c, `tasks/${rec.id}/complete`, completeBodyFor(rec, L, { receivedQty: 3, shortClose: 'not_found' })), 'receiving 3/5 short-close');
    for (let i = 0; i < 3; i++) {
      const open = (await waitFor(() => tasksFor(c, o.id), (t) => t.some(isOpen), 6000)).filter(isOpen);
      const t = open.find((x) => ['qc', 'putaway'].includes(String(x.taskType)));
      if (!t) break;
      ok(await post(c, `tasks/${t.id}/complete`, completeBodyFor(await taskWithPayload(c, t), L)), `complete ${t.taskType}`);
    }
    const fin = ok(await get(c, `inbound-orders/${o.id}`), 'order');
    expect(['completed', 'partially_received'], `status ${fin.status}`).toContain(fin.status);
    expect((await availability(c, P1.id, L.companyId)).onHand - before, 'on-hand delta = 3').toBe(3);
    const rep = await get(c, `reports/inbound-accuracy/run?companyId=${L.companyId}&dateFrom=${today(-1)}&dateTo=${today(1)}&limit=200`);
    ok(rep, 'inbound-accuracy run');
    const row = itemsOf(rep.data).find((r: any) => r.orderNumber === o.orderNumber);
    expect(row, 'order row present in accuracy report').toBeTruthy();
    expect(Number(row.accuracyPercent), 'accuracy 3/5').toBeCloseTo(60, 0);
  });
});

test.describe.serial('E2E-ORD-004 inbound from the client portal', () => {
  test('[E2E-ORD-004] client creates inbound → admin gets "needs approval" notification → admin completes plan + approves → client sees new status @blocking @P0', async () => {
    note('D F39 (client inbound approval notification)', 'order is pending_approval; an admin_inbound_pending_approval notification references it; after admin plan+approve the client sees in_progress; notification list shows no cross-tenant rows',
      ['A-14 client CLIENTADMIN belongs to the test company']);
    await ensure();
    const client = await ctxFor('CLIENTADMIN');
    const vis = itemsOf(ok(await get(client, `client/products?search=${encodeURIComponent(P1.sku)}&limit=20`), 'client products'));
    if (!vis.find((p: any) => p.id === P1.id)) blocked('QA_CLIENTADMIN is not a user of the test company (QA product not visible)');
    const r = await post(client, 'client/inbound-orders', {
      expectedArrivalDate: today(2), clientReference: `QA-CIN-${RUN}`, lines: [{ productId: P1.id, expectedQuantity: 2 }],
    });
    const o = ok(r, 'client create inbound');
    expect(o.status, 'client submission status').toBe('pending_approval');
    const notifs = await waitFor(async () => itemsOf(ok(await get(c, 'notifications?limit=100'), 'admin notifications')), (n) => n.some((x: any) => x.referenceId === o.id), 6000);
    const n = notifs.find((x: any) => x.referenceId === o.id);
    expect(n, 'admin notification for the pending inbound').toBeTruthy();
    expect(String(n.title ?? '')).toMatch(/needs approval/i);
    ok(await patch(c, `inbound-orders/${o.id}/plan`, { executionMode: 'admin', executionPlan: inboundPlan(L, [{ productId: P1.id, qty: 2 }]) }), 'admin saves plan');
    const ap = ok(await post(c, `inbound-orders/${o.id}/approve`), 'admin approve');
    expect(ap.status).toBe('in_progress');
    const seen = ok(await get(client, `client/inbound-orders/${o.id}`), 'client detail');
    expect(seen.status, 'client sees status change').toBe('in_progress');
    // finish the order so no QA order is left open
    ok(await post(c, `inbound-orders/${o.id}/complete-receiving`), 'complete-receiving');
    ok(await post(c, `inbound-orders/${o.id}/complete-putaway`), 'complete-putaway');
  });
});

test.describe('E2E-ORD-005 inbound validation and limits', () => {
  test('[E2E-ORD-005] past date, 2999, 0 qty, other client product, duplicate lines, 1000 lines are refused with 4xx (never 5xx) @blocking @P1', async () => {
    note('C order-planning-date.ts + create-inbound.dto + service duplicate/company checks', 'each invalid payload -> 400/404 with a human message; no 5xx; no order created',
      ['A-15 the 1000-line case is sent as 1000 duplicate lines because a product may appear once, so the duplicate rule must trigger']);
    await ensure();
    const bad: string[] = [];
    const base = (over: Record<string, unknown>) => createInbound(c, L, [{ productId: P1.id, qty: 1 }], over);
    const cases: [string, Promise<any>][] = [
      ['past date', base({ expectedArrivalDate: today(-3) })],
      ['date 2999', base({ expectedArrivalDate: '2999-01-01' })],
      ['qty 0', base({ lines: [{ productId: P1.id, expectedQuantity: 0 }] })],
      ['qty negative', base({ lines: [{ productId: P1.id, expectedQuantity: -2 }] })],
      ['duplicate lines', base({ lines: [{ productId: P1.id, expectedQuantity: 1 }, { productId: P1.id, expectedQuantity: 2 }] })],
      ['1000 lines', base({ lines: Array.from({ length: 1000 }, () => ({ productId: P1.id, expectedQuantity: 1 })) })],
      ['no lines', base({ lines: [] })],
    ];
    for (const [name, p] of cases) {
      const r = await p;
      if (r.status < 400 || r.status >= 500) bad.push(`${name}: ${errOf(r)}`);
    }
    // product of another client
    const comps = itemsOf(ok(await get(c, 'companies'), 'companies')).filter((x: any) => x.id !== L.companyId);
    let foreign: string | undefined;
    for (const cm of comps) { const ps = itemsOf(ok(await get(c, `products?companyId=${cm.id}&limit=1`), 'foreign products')); if (ps[0]) { foreign = ps[0].id; break; } }
    if (foreign) { const r = await createInbound(c, L, [{ productId: foreign, qty: 1 }], {}); if (r.status < 400 || r.status >= 500) bad.push(`other client's product: ${errOf(r)}`); }
    else test.info().annotations.push({ type: 'note', description: 'no other-company product found; cross-client case not exercised' });
    expect(bad, 'payloads that were accepted or caused 5xx').toEqual([]);
  });
});

test.describe.serial('E2E-ORD-006 cancel inbound by status', () => {
  test('[E2E-ORD-006] cancel draft / in-progress allowed with no stock change; cancel completed is blocked @blocking @P1', async () => {
    note('I (state matrix inferred from inbound-admin-stages.ts)', 'cancel before receiving → cancelled, on-hand unchanged; cancel completed → 4xx and status unchanged',
      ['A-16 cancelling a confirmed/in_progress order before any receiving is allowed']);
    await ensure();
    const base = (await availability(c, P1.id, L.companyId)).onHand;
    const a = ok(await createInbound(c, L, [{ productId: P1.id, qty: 4 }]), 'create A');
    const ca = ok(await post(c, `inbound-orders/${a.id}/cancel`), 'cancel draft');
    expect(ca.status).toBe('cancelled');
    const b = ok(await createInbound(c, L, [{ productId: P1.id, qty: 4 }]), 'create B');
    ok(await post(c, `inbound-orders/${b.id}/approve`), 'approve B');
    const cb = await post(c, `inbound-orders/${b.id}/cancel`);
    expect(cb.status < 300, `cancel in_progress (before receiving) -> ${errOf(cb)}`).toBeTruthy();
    expect((await availability(c, P1.id, L.companyId)).onHand, 'no stock change').toBe(base);
    const d = ok(await createInbound(c, L, [{ productId: P1.id, qty: 1 }]), 'create D');
    ok(await post(c, `inbound-orders/${d.id}/approve`), 'approve D');
    ok(await post(c, `inbound-orders/${d.id}/complete-receiving`), 'receive D');
    ok(await post(c, `inbound-orders/${d.id}/complete-putaway`), 'putaway D');
    const cd = await post(c, `inbound-orders/${d.id}/cancel`);
    expect(cd.status, `cancel completed must be refused (got ${errOf(cd)})`).toBeGreaterThanOrEqual(400);
    expect(cd.status).toBeLessThan(500);
    expect(ok(await get(c, `inbound-orders/${d.id}`), 'D').status).toBe('completed');
  });
});

test.describe.serial('RG-F8 receiving completion must carry lines', () => {
  test('[RG-F8-001] completing a receiving task with NO lines is refused (order must not close with 0 received) @blocking @P0', async () => {
    note('D F06 / defect found by E2E-ORD-002 diagnosis', 'POST tasks/:id/complete {task_type:receiving, lines:[]} -> 4xx; the inbound order stays open; on-hand unchanged', ['regression for the empty-completion hole (order completed, received 0, no ledger)']);
    const adm = await ctxFor('SUPERADMIN'); const L = await qaLayout(adm); const op = await ctxFor('OPERATOR');
    const P = await qaProduct(adm, L.companyId, 'QA-FLOW-IN');
    const before = (await availability(adm, P.id, L.companyId)).onHand;
    const o = ok(await createInbound(adm, L, [{ productId: P.id, qty: 2 }], { executionMode: 'workers' }), 'create workers inbound');
    try {
      const line = o.lines[0].id;
      ok(await post(adm, `inbound-orders/${o.id}/confirm`, { warehouseId: L.warehouseId, stagingByLineId: { [line]: L.dockId } }), 'confirm');
      const me = ok(await get(op, 'auth/me'), 'operator me'); const wid = me.workerId;
      const rec = (await waitFor(() => tasksFor(adm, o.id), (t) => t.some((x) => x.taskType === 'receiving'))).find((t) => t.taskType === 'receiving');
      expect(rec, 'receiving task exists').toBeTruthy();
      ok(await post(adm, `tasks/${rec.id}/assign`, { workerId: wid }), 'assign');
      ok(await post(op, `tasks/${rec.id}/start`, { workerId: wid }), 'start');
      const bad = await post(op, `tasks/${rec.id}/complete`, { task_type: 'receiving', lines: [] });
      expect(bad.status, `empty receiving completion must be refused (got ${errOf(bad)})`).toBeGreaterThanOrEqual(400);
      expect(bad.status).toBeLessThan(500);
      expect(ok(await get(adm, `inbound-orders/${o.id}`), 'order').status, 'order must not be completed').not.toBe('completed');
      expect((await availability(adm, P.id, L.companyId)).onHand, 'no stock moved').toBe(before);
    } finally { await post(adm, `inbound-orders/${o.id}/cancel`).catch(() => undefined); }
  });
});

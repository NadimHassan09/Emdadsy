import { test, expect } from '@playwright/test';
import { note } from '../../lib/tags';
import { as, list, unwrap, hasSql, sql, noFixture } from './_helpers';
import { blocked } from '../../lib/tags';

/** 03 §2.2 Orders & stock. Lifecycle/race tests mutate stock and therefore need the QA fixture factory (QA- company, product, stock) — they are BLOCKED until it exists, never passed. */
test.describe('IT-ORD orders & stock', () => {
  test('[IT-ORD-001] inbound lifecycle create→approve→receive→putaway→complete: stock, ledger, GRN, notifications exactly once @blocking @P0', async () => {
    note('S: 03 §2.2', 'each lifecycle step moves status once; ledger rows = lines; stock += received qty; GRN + notification once', ['A-FIXTURE']);
    await as('SUPERADMIN');
    noFixture('inbound order with 2 lines in the QA company + receiving location');
  });
  test('[IT-ORD-002] outbound lifecycle create→confirm→allocate→pick→pack→ship: reservation→ledger out, delivery note @blocking @P0', async () => {
    note('S: 03 §2.2', 'reservation created at allocate, fulfilled at ship, ledger out = qty, DN generated once', ['A-FIXTURE']);
    await as('SUPERADMIN');
    noFixture('outbound order against QA stock');
  });
  test('[IT-ORD-003] race: 20 parallel outbound confirms for 5 units → ≤5 allocated, no negative stock, rest INSUFFICIENT_STOCK @blocking @P0', async () => {
    note('S: 03 §2.2', 'allocated ≤ 5; current_stock.quantity_on_hand ≥ 0; others fail with INSUFFICIENT_STOCK (not 500)', ['A-FIXTURE']);
    await as('SUPERADMIN');
    noFixture('product with exactly 5 units + 20 draft outbound orders');
  });
  test('[IT-ORD-004] race: double receive / complete / putaway is idempotent, one ledger set @blocking @P0', async () => {
    note('S: 03 §2.2', 'second identical call → same result or 409; ledger rows unchanged', ['A-FIXTURE']);
    await as('SUPERADMIN');
    noFixture('inbound order ready to receive');
  });
  test('[IT-ORD-005] cancel at every status releases reservations, voids COD, reverses fee @blocking @P0', async () => {
    note('S: 03 §2.2', 'after each cancel: inventory/consistency/validate clean, no active reservation, COD record void, fee reversed', ['A-FIXTURE']);
    await as('SUPERADMIN');
    noFixture('one order per status (draft…ready_to_ship) with COD');
  });

  test('[IT-ORD-006] OMS ↔ outbound sync (D-048): delivered/returned OMS never disagrees with outbound @blocking @P0', async () => {
    note('S: D-048 regression', '0 rows: OMS delivered whose outbound is not shipped/delivered/externally_fulfilled; OMS returned whose outbound is draft/cancelled', ['A-D048']);
    if (!hasSql()) blocked('QA_DATABASE_URL not set');
    const rows = sql(`select o.order_number, o.status, b.status from oms_orders o join outbound_orders b on b.id=o.outbound_order_id
      where (o.status='delivered' and b.status not in ('shipped','delivered','externally_fulfilled'))
         or (o.status='returned' and b.status in ('draft','cancelled')) limit 50`);
    expect(rows.map((r) => r.join(' / ')), 'desynced OMS/outbound pairs').toEqual([]);
  });

  test('[IT-ORD-007] D-047: cancelled OMS orders leave no active reservations @blocking @P0', async () => {
    note('S: D-047 regression', '0 active stock_reservations on outbound orders linked to cancelled OMS orders');
    if (!hasSql()) blocked('QA_DATABASE_URL not set');
    const rows = sql(`select o.order_number, count(*) from oms_orders o join stock_reservations r on r.outbound_order_id=o.outbound_order_id
      where o.status='cancelled' and r.status='active' group by 1 limit 50`);
    expect(rows.map((r) => r.join(' x ')), 'cancelled OMS orders still holding stock').toEqual([]);
  });

  test('[IT-ORD-008] imports (OMS/inbound/outbound/client): 1,000 rows, partial invalid, duplicates, resume, tolerant phone/date/Arabic @nonblocking @P1', async () => {
    note('S: 03 §2.2', 'counts + per-row error list; duplicates reported; nothing 500', ['A-FIXTURE']);
    await as('SUPERADMIN');
    noFixture('1,000-row QA- import file generator + multipart upload');
  });
  test('[IT-ORD-009] batches: membership persists after status change; bulk actions; picking ≠ packing PDFs; waybills @nonblocking @P1', async () => {
    note('S: 03 §2.2', 'batch membership stable; instructions PDF differs from labels PDF; waybill export non-empty', ['A-FIXTURE']);
    const s = await as('SUPERADMIN');
    const batches = await list(s.api, s.h, 'oms/batches?limit=5');
    if (!batches.length) noFixture('an OMS batch');
    const d1 = unwrap(await (await s.api.get(`oms/batches/${batches[0].id}`, { headers: s.h })).json());
    const d2 = unwrap(await (await s.api.get(`oms/batches/${batches[0].id}`, { headers: s.h })).json());
    expect((d1.orders ?? d1.items ?? []).length, 'membership stable across reads').toBe((d2.orders ?? d2.items ?? []).length);
    noFixture('status change + bulk action on batch members (mutation)');
  });
  test('[IT-ORD-010] returns (OMS + WMS): qty guard, stages, restock location, rollback; ledger signs @blocking @P0', async () => {
    note('S: 03 §2.2', 'return qty ≤ shipped; restock ledger sign +; rollback restores', ['A-FIXTURE']);
    await as('SUPERADMIN');
    noFixture('delivered QA order to return');
  });
  test('[IT-ORD-011] warehouse workflow: tasks only for worker mode; assign/start/complete; inventory effect once @nonblocking @P1', async () => {
    note('S: 03 §2.2', 'task generated only when worker mode on; completing twice has one inventory effect', ['A-FIXTURE']);
    await as('OPERATOR');
    noFixture('allocated outbound order with worker mode on');
  });
  test('[IT-ORD-012] cycle count full path → adjustments @nonblocking @P1', async () => {
    note('S: 03 §2.2', 'count → reconcile → post: adjustment lines = variance, ledger rows once', ['A-FIXTURE']);
    await as('MANAGER');
    noFixture('cycle-count over QA stock');
  });
  test('[IT-ORD-013] number sequences under concurrency (1,000 parallel creates): unique, gap policy documented @nonblocking @P2', async () => {
    note('S: 03 §2.2', 'no duplicate order_number; gaps (if any) match documented policy', ['A-FIXTURE']);
    await as('SUPERADMIN');
    noFixture('1,000 QA- draft orders (load); uniqueness of existing numbers is checked in IT-INV-009');
  });

  test('[IT-ORD-014] B3 traceability: OMS order detail lists source inbound orders; reverse lookup @nonblocking @P2', async () => {
    note('S: backlog B3', 'OMS order detail exposes source inbound order(s) (field name contains inbound)', ['A-B3']);
    const s = await as('SUPERADMIN');
    const o = (await list(s.api, s.h, 'oms/orders?limit=1'))[0];
    if (!o) blocked('no OMS order on staging');
    const d = unwrap(await (await s.api.get(`oms/orders/${o.id}`, { headers: s.h })).json());
    const hit = JSON.stringify(Object.keys(d ?? {})) + JSON.stringify(d?.lines?.[0] ? Object.keys(d.lines[0]) : []);
    expect(hit, 'no source-inbound field on OMS order detail → B3 not implemented').toMatch(/inbound/i);
  });
});

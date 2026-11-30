import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  batchWaybillTargets,
  canPrintWaybill,
  mergeSkipCounts,
  planWaybills,
  waybillDownloadMessage,
} from './oms-waybill-selection';

/**
 * M2-07 — bulk waybills on the admin screens. The rule lives on the server; each list and
 * batch row carries `waybill` (the server's answer). F2–F5: order list, BA1–BA4: batch page.
 */

const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');

type Reason = 'not_ready_to_ship' | 'awaiting_carrier_tracking';
const row = (id: string, orderNumber: string, waybill: { printable: boolean; reason: Reason | null } | null) => ({
  id,
  orderNumber,
  waybill,
});
const PRINTABLE = { printable: true, reason: null };
const NOT_READY = { printable: false, reason: 'not_ready_to_ship' as const };
const WAITING = { printable: false, reason: 'awaiting_carrier_tracking' as const };

describe('M2-07 order list', () => {
  it('F2: the button count is the printable count; cancelled and between-carrier orders are not counted', () => {
    const rows = [
      row('a', 'O-1', PRINTABLE),
      row('cancelled', 'O-2', NOT_READY), // the server answers not_ready_to_ship for cancelled
      row('between', 'O-3', WAITING),
      row('old-row', 'O-4', null), // no answer from the server → never printable
    ];
    expect(rows.filter(canPrintWaybill).map((r) => r.id)).toEqual(['a']);
  });

  it('F3: only printable orders are sent, in the order selected', () => {
    const plan = planWaybills([
      row('m2', 'O-2', PRINTABLE),
      row('p1', 'O-3', NOT_READY),
      row('c2', 'O-4', WAITING),
      row('m1', 'O-1', PRINTABLE),
    ]);
    expect(plan.ids).toEqual(['m2', 'm1']);
    expect(plan.skipped).toEqual({ not_ready_to_ship: 1, awaiting_carrier_tracking: 1 });
  });

  it('F4: the message gives the number printed and skipped with reasons, in English and Arabic', () => {
    const result = { count: 3, skipped: { not_ready_to_ship: 1, awaiting_carrier_tracking: 2 } };
    expect(waybillDownloadMessage(result, false)).toBe(
      "3 waybills ready. 3 skipped: 1 not ready to ship yet, 2 waiting for the carrier's tracking number.",
    );
    expect(waybillDownloadMessage(result, true)).toBe(
      'تم تجهيز 3 بوالص. تم تخطي 3: 1 لم يصبح جاهزاً للشحن بعد، 2 بانتظار رقم التتبع من شركة الشحن.',
    );
    expect(waybillDownloadMessage({ count: 1, skipped: {} }, false)).toBe('1 waybill ready.');
  });

  it("F4: the server's count wins, and its skipped orders are added to the page's", () => {
    // The page sent 2 printable orders, but one lost its tracking number in between.
    const pageSkipped = { not_ready_to_ship: 1 };
    const server = { count: 1, skipped: { awaiting_carrier_tracking: 1 } };
    const message = waybillDownloadMessage(
      { count: server.count, skipped: mergeSkipCounts(pageSkipped, server.skipped) },
      false,
    );
    expect(message).toMatch(/^1 waybill ready\. 2 skipped:/);
    const list = read('../pages/OmsOrdersListPage.tsx');
    expect(list).toMatch(/waybillDownloadMessage\(\s*\{\s*count: result\.count/);
    expect(list).toContain('mergeSkipCounts(plan.skipped, result.skipped)');
  });

  it('F5: the list, the bulk button and the row action all use the shared rule (no local copies)', () => {
    const list = read('../pages/OmsOrdersListPage.tsx');
    const rowActions = read('../components/oms/useOmsOrderRowActions.tsx');
    for (const source of [list, rowActions]) {
      expect(source).not.toMatch(/function canOrderHaveWaybill/);
      expect(source).not.toMatch(/WAYBILL_STATUSES|eligibleStatuses/);
      expect(source).toMatch(/if \(canPrintWaybill\(row\)\)/);
    }
    expect(list).toContain('planWaybills(selectedOrders)');
  });
});

describe('M2-07 batch page', () => {
  const orders = [
    row('o10', 'B-10', PRINTABLE),
    row('o2', 'B-2', PRINTABLE),
    row('o3', 'B-3', WAITING),
    row('o4', 'B-4', NOT_READY),
  ];

  it('BA1: with no selection, every printable order of the batch, sorted by order number', () => {
    const targets = batchWaybillTargets(orders, new Set());
    expect(targets.ids).toEqual(['o2', 'o10']);
    expect(targets.total).toBe(4);
    expect(targets.skipped).toEqual({ awaiting_carrier_tracking: 1, not_ready_to_ship: 1 });
  });

  it('BA2: with a selection, only the selected printable orders, and the count matches', () => {
    const targets = batchWaybillTargets(orders, new Set(['o10', 'o3']));
    expect(targets.ids).toEqual(['o10']);
    expect(targets.skipped).toEqual({ awaiting_carrier_tracking: 1 });
  });

  it('BA3: a selection with nothing printable sends nothing and never falls back to the whole batch', () => {
    const targets = batchWaybillTargets(orders, new Set(['o3', 'o4']));
    expect(targets.ids).toEqual([]);
    const page = read('../pages/OmsBatchDetailPage.tsx');
    expect(page).toContain('disabled={waybillTargets.ids.length === 0}');
    expect(page).toContain('title={waybillTargetsBlockedReason}');
    expect(page).not.toMatch(/source\.length \? source : printable/);
  });

  it('BA4: the batch page uses the shared rule, not its own status list', () => {
    const page = read('../pages/OmsBatchDetailPage.tsx');
    expect(page).not.toMatch(/CONFIRMED_SHIPPING|function labelReadiness/);
    expect(page).toContain('batchWaybillTargets(orders, selected)');
    expect(page).toMatch(/downloadBatchLabels\(id, waybillTargets\.ids, 'download'\)/);
    expect(page).toMatch(/downloadBatchLabels\(id, waybillTargets\.ids, 'print'\)/);
  });
});

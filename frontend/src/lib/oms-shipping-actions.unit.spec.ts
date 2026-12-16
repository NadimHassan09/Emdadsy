import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  canCompleteDispatch,
  manualShippingOffered,
  sentOrderIds,
  serverMessageIn,
  shippingStep,
  waybillDialogPlan,
} from './oms-shipping-actions';

/**
 * Client 2026-12-16, written before the code from his three reports on bulk shipping:
 * 1. "after we send through the carrier link and confirm, there is no button to download the waybills
 *    we shipped; we go out and download them one by one, so some are forgotten or shipped twice";
 * 2. "'Confirm shipping complete' and 'Complete dispatch' always both show, whatever the status; we
 *    press one, it errors, we try the other";
 * 3. "with a carrier filter chosen, Manual shipping still shows".
 * Production, 15 Dec: OMS-2026-11236 / 11237 were sent to Sila at 09:56 UTC; Sila gave their
 * tracking numbers at 09:58, so their waybills could not print yet when he looked.
 */

const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const order = (status: string, outbound: string | null) => ({
  status,
  linkedOutboundOrder: outbound ? { status: outbound } : null,
});

describe('One shipping action per order — the step the server accepts (outbound-admin-stages.ts)', () => {
  it('SA1: shipment step (method or details) → shipping, never dispatch', () => {
    expect(shippingStep(order('ready_to_ship', 'waiting_for_shipping_method'))).toBe('shipping');
    expect(shippingStep(order('ready_to_ship', 'waiting_for_shipping_details'))).toBe('shipping');
    expect(canCompleteDispatch(order('ready_to_ship', 'waiting_for_shipping_details'))).toBe(false);
  });

  it('SA2: shipping confirmed (warehouse order ready_to_ship) → dispatch only, never confirm again', () => {
    expect(shippingStep(order('ready_to_ship', 'ready_to_ship'))).toBe('dispatch');
    expect(canCompleteDispatch(order('ready_to_ship', 'ready_to_ship'))).toBe(true);
  });

  it('SA3: "Ready to ship" on the order alone is not enough: the server checks the warehouse order', () => {
    expect(shippingStep(order('ready_to_ship', null))).toBeNull();
    expect(shippingStep(order('ready_to_ship', 'packed'))).toBeNull(); // the server refuses dispatch from packed
    expect(shippingStep(order('ready_to_ship', 'packing'))).toBeNull();
  });

  it('SA4: shipped, cancelled or rejected orders get neither action', () => {
    expect(shippingStep(order('out_for_delivery', 'shipped'))).toBeNull();
    expect(shippingStep(order('cancelled', 'ready_to_ship'))).toBeNull();
    expect(shippingStep(order('rejected', 'waiting_for_shipping_details'))).toBeNull();
  });

  it('SA5: the order list bar and row menu, the row-actions menu and the batch page all use this rule', () => {
    const list = read('../pages/OmsOrdersListPage.tsx');
    expect(list).toMatch(/const dispatchEligibleOrders = useMemo\(\s*\(\) => selectedOrders\.filter\(canCompleteDispatch\)/);
    expect(list).toMatch(/shippingStep\(o\) === 'shipping'/);
    expect(list).toMatch(/if \(canCompleteDispatch\(row\) && outboundId\)/);
    const rowActions = read('../components/oms/useOmsOrderRowActions.tsx');
    expect(rowActions).toMatch(/canCompleteDispatch\(row\)/);
    expect(rowActions).toMatch(/shippingStep\(row\) === 'shipping'/);
    const batch = read('../pages/OmsBatchDetailPage.tsx');
    expect(batch).toMatch(/const dispatch = scoped\.filter\(canCompleteDispatch\)/);
  });
});

describe('Manual shipping under a carrier filter — only where that carrier cannot take the order', () => {
  it('MO1: Auto and Manual filters always offer manual shipping', () => {
    expect(manualShippingOffered('auto', 3)).toBe(true);
    expect(manualShippingOffered('auto', null)).toBe(true);
    expect(manualShippingOffered('manual', 0)).toBe(true);
    expect(manualShippingOffered('MANUAL', 2)).toBe(true);
  });

  it('MO2: a carrier filter with that carrier offering the order → no manual option', () => {
    expect(manualShippingOffered('SILA_SY', 1)).toBe(false);
    expect(manualShippingOffered('مسارات', 2)).toBe(false);
  });

  it('MO3: a carrier filter and the carrier has nothing for this order (or its address is incomplete) → manual stays', () => {
    expect(manualShippingOffered('BABEL_EXPRESS', 0)).toBe(true);
  });

  it('MO4: a carrier filter while the rates are not known yet → no manual option (he chose a carrier)', () => {
    expect(manualShippingOffered('SILA_SY', null)).toBe(false);
  });

  it('MO5: every manual button in the window goes through the rule', () => {
    const modal = read('../components/oms/OmsBulkShippingDetailsModal.tsx');
    const buttons = modal.match(/onClick=\{\(\) => handleSelectManual\(row\.orderId\)\}/g) ?? [];
    const gated = modal.match(/manualShippingOffered\(companyFilter, /g) ?? [];
    expect(buttons.length).toBe(3);
    expect(gated.length).toBeGreaterThanOrEqual(3);
  });
});

describe('Waybills for the orders just shipped, in the bulk shipping window', () => {
  it('WB1: the orders to print are the ones sent or confirmed in the window, in its order', () => {
    const rows = [
      { orderId: 'a', status: 'success' },
      { orderId: 'b', status: 'failed' },
      { orderId: 'c', status: 'completed' },
      { orderId: 'd', status: 'pending' },
      { orderId: 'e', status: 'blocked' },
    ];
    expect(sentOrderIds(rows)).toEqual(['a', 'c']);
  });

  it('WB2: the server message is shown in the screen language only', () => {
    const msg =
      "No shipping labels for the selected orders: 2 waiting for the carrier's tracking number. / لا توجد بوالص للطلبات المحددة: 2 بانتظار رقم التتبع من شركة الشحن.";
    expect(serverMessageIn(msg, true)).toBe('لا توجد بوالص للطلبات المحددة: 2 بانتظار رقم التتبع من شركة الشحن.');
    expect(serverMessageIn(msg, false)).toBe("No shipping labels for the selected orders: 2 waiting for the carrier's tracking number.");
    expect(serverMessageIn('Network Error', true)).toBe('Network Error');
    expect(serverMessageIn('a / b', true)).toBe('a / b'); // not an English / Arabic pair
  });

  it('WB5: the dialog plan: ready, waiting for the carrier, and never the same waybill twice', () => {
    const items = [
      { orderId: 'a', orderNumber: 'A', printable: true, reason: null },
      { orderId: 'b', orderNumber: 'B', printable: false, reason: 'awaiting_carrier_tracking' as const },
      { orderId: 'c', orderNumber: 'C', printable: false, reason: 'not_ready_to_ship' as const },
    ];
    const first = waybillDialogPlan(items, new Set());
    expect(first.ready).toEqual(['a']);
    expect(first.waiting.map((w) => w.orderNumber)).toEqual(['B']);
    expect(first.notReady.map((w) => w.orderNumber)).toEqual(['C']);
    expect(first.toDownload).toEqual(['a']);
    expect(first.allDownloaded).toBe(false);

    // A was downloaded; B's number arrives: only B is offered, A is not printed again.
    const later = waybillDialogPlan([{ ...items[0] }, { ...items[1], printable: true, reason: null }], new Set(['a']));
    expect(later.toDownload).toEqual(['b']);
    expect(later.waiting).toEqual([]);

    // Everything downloaded and nothing waiting: done (a deliberate "download again" sends all ready).
    const done = waybillDialogPlan([{ ...items[0] }, { ...items[1], printable: true, reason: null }], new Set(['a', 'b']));
    expect(done.toDownload).toEqual([]);
    expect(done.allDownloaded).toBe(true);
  });

  it('WB3: the window footer has a download for the sent orders, next to Confirm', () => {
    const modal = read('../components/oms/OmsBulkShippingDetailsModal.tsx');
    expect(modal).toContain('data-testid="bulk-ship-download-waybills"');
    expect(modal).toMatch(/sentOrderIds\(rows\)/);
  });

  it('WB4: after Confirm, the confirmed orders get a waybill dialog instead of disappearing with the window', () => {
    const modal = read('../components/oms/OmsBulkShippingDetailsModal.tsx');
    expect(modal).toContain('<ShippedWaybillsDialog');
    expect(modal).toMatch(/setShippedOrderIds\(/);
    const dialog = read('../components/oms/ShippedWaybillsDialog.tsx');
    expect(dialog).toContain('OmsApi.downloadWaybillsPdf');
    expect(dialog).toContain('waybillDownloadMessage');
    expect(dialog).toContain('serverMessageIn');
  });
});

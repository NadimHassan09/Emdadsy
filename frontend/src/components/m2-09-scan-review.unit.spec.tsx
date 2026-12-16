// @vitest-environment jsdom
/**
 * M2-09 "scan first, confirm once": scanning only looks the orders up; the page shows the list for a
 * last check (remove the wrong ones), and only Apply changes anything. Checked with the real scan
 * window, the real review window and the same lookup / apply code the pages use.
 */
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ── Fake decoder (camera scans) ──────────────────────────────────────────────────────────────────
const frames: Array<Array<{ text: string; format: string }>> = [];
vi.mock('../lib/scanner/detector', () => ({
  configureZxing: () => undefined,
  zxingOverrides: () => ({}),
  // ~30 frames a second, like a phone camera (a code must be held steady to count, 2026-12-16).
  createBarcodeDetector: async () => ({
    detect: async () => {
      await new Promise((r) => setTimeout(r, 33));
      return frames.shift() ?? [];
    },
  }),
}));

// ── Fake API ─────────────────────────────────────────────────────────────────────────────────────
type CodHit = { codRecordId: string; omsOrderId: string; orderNumber: string; clientName: string; status: string };
let codDb: Record<string, CodHit> = {};
const lookupByScan = vi.fn(async (code: string) => {
  const hit = codDb[code];
  if (!hit) throw new Error(`No order found for code (${code}). Scan the correct waybill QR.`);
  return hit;
});
const codSetStatus = vi.fn(async (_id: string, _status: string) => ({}));
const codSetStatusByScan = vi.fn();

type Ord = { id: string; orderNumber: string; trackingNumber?: string; status: string; linkedOutboundOrder?: { status: string } };
let orders: Ord[] = [];
const omsList = vi.fn(async ({ orderSearch }: { orderSearch: string }) => ({
  items: orders.filter((o) =>
    [o.orderNumber, o.trackingNumber].some((v) => v && v.toLowerCase() === orderSearch.toLowerCase()),
  ),
}));
const omsCalls = {
  confirm: vi.fn(async (_id: string) => ({})),
  approve: vi.fn(async (_id: string) => ({})),
  delivered: vi.fn(async (_id: string) => ({})),
  // M1-01 (D-127): the "failed" window records a failed attempt (the status stays Out for delivery).
  recordFailedAttempt: vi.fn(async (_id: string) => ({})),
  scanShippingTransition: vi.fn(async (input: { code: string; action: string }) => ({
    ok: true,
    alreadyApplied: false,
    action: input.action,
    orderNumber: input.code,
  })),
};

vi.mock('../api/oms', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  CodApi: {
    lookupByScan: (code: string) => lookupByScan(code),
    setStatus: (id: string, status: string) => codSetStatus(id, status),
    setStatusByScan: (...a: unknown[]) => codSetStatusByScan(...a),
  },
  OmsApi: {
    list: (p: { orderSearch: string }) => omsList(p),
    confirm: (id: string) => omsCalls.confirm(id),
    approve: (id: string) => omsCalls.approve(id),
    delivered: (id: string) => omsCalls.delivered(id),
    recordFailedAttempt: (id: string) => omsCalls.recordFailedAttempt(id),
    scanShippingTransition: (i: { code: string; action: string }) => omsCalls.scanShippingTransition(i),
  },
}));

import { SCAN_PACE } from '../lib/scanner/scan-pace';
import { ScanThenReview } from './scanner/ScanThenReview';
import { COD_SCAN_STATUSES, codReviewApply, codReviewLookup } from '../lib/oms-cod-scan-review';
import { orderReviewApply, orderReviewLookup, type OrderScanAction } from '../lib/oms-status-scan-review';

// ── Fake camera ──────────────────────────────────────────────────────────────────────────────────
beforeEach(() => {
  frames.length = 0;
  codDb = {};
  orders = [];
  for (const m of [lookupByScan, codSetStatus, codSetStatusByScan, omsList, ...Object.values(omsCalls)]) m.mockClear();
  const track = { stop: vi.fn(), getCapabilities: () => ({}), applyConstraints: async () => undefined };
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [track], getVideoTracks: () => [track] })) },
  });
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
  Object.defineProperty(HTMLMediaElement.prototype, 'play', { configurable: true, value: async () => undefined });
  Object.defineProperty(HTMLMediaElement.prototype, 'readyState', { configurable: true, get: () => 4 });
  Object.defineProperty(HTMLVideoElement.prototype, 'videoWidth', { configurable: true, get: () => 1920 });
  Object.defineProperty(HTMLVideoElement.prototype, 'videoHeight', { configurable: true, get: () => 1080 });
  (window as unknown as { AudioContext?: unknown }).AudioContext = undefined;
  Object.assign(SCAN_PACE, { sameCodeBlockMs: 300, showMs: { ok: 30, warning: 30 }, errorTapGuardMs: 0 });
});
afterEach(() => cleanup());

/** A file of the admin app, read as text (vitest runs from frontend/). */
const source = (p: string) => readFileSync(resolve(process.cwd(), 'src', p), 'utf8');

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────
const cod = (n: number, status = 'pending', extra: Partial<CodHit> = {}): CodHit => ({
  codRecordId: `cod-${n}`,
  omsOrderId: `oms-${n}`,
  orderNumber: `EMD-2025-0000${n}`,
  clientName: 'Client A',
  status,
  ...extra,
});

function renderCod(target: 'pending' | 'available' | 'returned', isArabic = false) {
  const onClose = vi.fn();
  const onApplied = vi.fn();
  render(
    <ScanThenReview
      open
      isArabic={isArabic}
      title="Returned by QR"
      onClose={onClose}
      onApplied={onApplied}
      targetLabel={isArabic ? 'مرتجع' : 'Returned'}
      lookup={(code) => codReviewLookup(code, target, isArabic)}
      apply={(entry) => codReviewApply(entry, target)}
    />,
  );
  return { onClose, onApplied };
}

function renderOrders(kind: OrderScanAction, isArabic = false) {
  const onApplied = vi.fn();
  render(
    <ScanThenReview
      open
      isArabic={isArabic}
      title="By QR"
      onClose={vi.fn()}
      onApplied={onApplied}
      targetLabel={kind}
      lookup={(code) => orderReviewLookup(code, kind, isArabic)}
      apply={(entry) => orderReviewApply(entry, kind)}
    />,
  );
  return { onApplied };
}

const typeAndEnter = async (text: string) => {
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: text } });
  fireEvent.submit(input.closest('form')!);
  // the scan window lists the result once the lookup has answered
  await waitFor(() => expect(screen.getByRole('list', { name: /scanned|الرموز/i })).toBeInTheDocument());
  await act(() => new Promise((r) => setTimeout(r, 0)));
};
const scanRows = () => within(screen.getByRole('list', { name: /scanned|الرموز/i })).queryAllByRole('listitem');
const finishScanning = (label = /^done$/i) => fireEvent.click(screen.getByRole('button', { name: label }));
const reviewList = () => screen.getByRole('list', { name: /orders to change|الطلبات المراد تغييرها/i });
const reviewRows = () => within(reviewList()).queryAllByRole('listitem');
const writes = () =>
  codSetStatus.mock.calls.length +
  codSetStatusByScan.mock.calls.length +
  Object.values(omsCalls).reduce((n, m) => n + m.mock.calls.length, 0);

async function scanAll(codes: string[]) {
  for (const c of codes) {
    const before = scanRows().length;
    await typeAndEnter(c);
    await waitFor(() => expect(scanRows().length).toBe(before + 1));
  }
}

// ── COD page ─────────────────────────────────────────────────────────────────────────────────────
describe('M2-09 P — COD page', () => {
  // FIN-0043: staff scan only Pending and Available; Returned is set by the return flow.
  it('P1: the scan buttons are Pending and Available — no "Paid out" or "Returned" by QR', () => {
    expect(COD_SCAN_STATUSES).toEqual(['pending', 'available']);
    const page = source('pages/OmsCodReturnsPages.tsx');
    expect(page).toMatch(/COD_SCAN_STATUSES\.map/);
    expect(page).not.toMatch(/COD_RECORD_STATUS_OPTIONS\.map\(\(opt\) => \(\s*<Button/);
  });

  // Owner 2026-12-16: "will be set to" read as if it had already happened; the row now says it
  // changes on Apply.
  it('P2: scan 3 orders → 3 rows "becomes Returned on Apply", nothing is written', async () => {
    codDb = { 'EMD-2025-00001': cod(1), 'EMD-2025-00002': cod(2), 'EMD-2025-00003': cod(3, 'available') };
    renderCod('returned');
    await scanAll(['EMD-2025-00001', 'EMD-2025-00002', 'EMD-2025-00003']);
    expect(scanRows()).toHaveLength(3);
    for (const r of scanRows()) expect(r).toHaveTextContent(/becomes "Returned" on Apply/);
    finishScanning();
    expect(reviewRows()).toHaveLength(3);
    expect(writes()).toBe(0);
  });

  it('P3: scan 3, then Cancel the review → nothing changed, window closed', async () => {
    codDb = { A: cod(1), B: cod(2), C: cod(3) };
    const { onClose, onApplied } = renderCod('returned');
    await scanAll(['A', 'B', 'C']);
    finishScanning();
    fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
    expect(onClose).toHaveBeenCalled();
    expect(onApplied).not.toHaveBeenCalled();
    expect(writes()).toBe(0);
  });

  it('P4: scan 3, Apply → 3 updated through the normal per-record change, a result on each row, list refreshed', async () => {
    codDb = { A: cod(1), B: cod(2), C: cod(3) };
    const { onApplied } = renderCod('returned');
    await scanAll(['A', 'B', 'C']);
    finishScanning();
    fireEvent.click(screen.getByRole('button', { name: /apply to 3 orders/i }));
    await waitFor(() => expect(onApplied).toHaveBeenCalledTimes(1));
    expect(codSetStatus.mock.calls).toEqual([
      ['cod-1', 'returned'],
      ['cod-2', 'returned'],
      ['cod-3', 'returned'],
    ]);
    expect(codSetStatusByScan).not.toHaveBeenCalled();
    for (const r of reviewRows()) expect(r).toHaveTextContent(/updated/i);
    expect(screen.getByText(/each order shows what happened/i)).toBeInTheDocument();
  });

  it('P5: one already has that status → its row says "No change" and it is not sent; the others are updated', async () => {
    codDb = { A: cod(1), B: cod(2, 'returned'), C: cod(3) };
    renderCod('returned');
    await scanAll(['A', 'B', 'C']);
    expect(scanRows().find((r) => r.textContent?.includes('EMD-2025-00002'))).toHaveTextContent(/already "Returned", no change/i);
    finishScanning();
    fireEvent.click(screen.getByRole('button', { name: /apply to 3 orders/i }));
    await waitFor(() => expect(codSetStatus).toHaveBeenCalledTimes(2));
    expect(codSetStatus.mock.calls.map((c) => c[0])).toEqual(['cod-1', 'cod-3']);
    const b = reviewRows().find((r) => r.textContent?.includes('EMD-2025-00002'))!;
    await waitFor(() => expect(b).toHaveTextContent(/no change/i));
  });

  it('P5b (2026-12-16): already in that status → amber "No change needed" screen; a new one → green "Added to the list"', async () => {
    codDb = { A: cod(1), B: cod(2, 'returned') };
    renderCod('returned');
    await scanAll(['B']);
    const shown = () => screen.queryByTestId('scan-result-screen');
    // Screens close after 30 ms in these tests: check colour and text in one go.
    await waitFor(() => {
      expect(shown()).toHaveAttribute('data-tone', 'warning');
      expect(shown()).toHaveTextContent(/no change needed/i);
      expect(shown()).toHaveTextContent('EMD-2025-00002');
      expect(shown()).toHaveTextContent('Already "Returned". Nothing will change.');
    });
    await waitFor(() => expect(shown()).toBeNull());
    await scanAll(['A']);
    // Pending, not done: the screen says when the change happens.
    await waitFor(() => {
      expect(shown()).toHaveAttribute('data-tone', 'ok');
      expect(shown()).toHaveTextContent(/added to the list/i);
      expect(shown()).toHaveTextContent('Becomes "Returned" when you press Apply.');
    });
  });

  it('P6b (2026-12-16): an unknown code → red "Not added" screen with the reason', async () => {
    renderCod('returned');
    await scanAll(['EMD-2025-99999']);
    await waitFor(() => expect(screen.getByTestId('scan-result-screen')).toHaveAttribute('data-tone', 'error'));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent(/not added/i);
    // The code is in the chip; the reason does not repeat it (owner 2026-12-16).
    expect(dialog).toHaveTextContent('No order has this code.');
    expect(dialog.textContent!.split('EMD-2025-99999').length - 1).toBe(1);
  });

  it('P6: unknown code / another company / no COD record → red row in the scan list, not added to the review', async () => {
    codDb = { A: cod(1) };
    renderCod('returned');
    await scanAll(['A', 'EMD-2025-99999']);
    const red = scanRows().find((r) => r.getAttribute('data-status') === 'error');
    expect(red).toHaveTextContent(/no order found.*EMD-2025-99999/i);
    finishScanning();
    expect(reviewRows()).toHaveLength(1);
  });

  it('P7: a status changed by someone else between scan and Apply → that row shows the server error; the others are applied', async () => {
    codDb = { A: cod(1), B: cod(2), C: cod(3) };
    codSetStatus.mockImplementation(async (id: string) => {
      if (id === 'cod-2') throw new Error('COD record was changed by someone else.');
      return {};
    });
    renderCod('returned');
    await scanAll(['A', 'B', 'C']);
    finishScanning();
    fireEvent.click(screen.getByRole('button', { name: /apply to 3 orders/i }));
    await waitFor(() => expect(codSetStatus).toHaveBeenCalledTimes(3));
    const b = reviewRows().find((r) => r.textContent?.includes('EMD-2025-00002'))!;
    await waitFor(() => expect(b).toHaveTextContent('COD record was changed by someone else.'));
    expect(screen.getByText(/2 updated.*1 failed/i)).toBeInTheDocument();
    codSetStatus.mockImplementation(async () => ({}));
  });

  it('P8: the same order by its order QR and then its tracking QR → one row, applied once', async () => {
    codDb = { 'EMD-2025-00001': cod(1), '990000000001': cod(1) };
    renderCod('returned');
    await scanAll(['EMD-2025-00001', '990000000001']);
    expect(scanRows()[0]).toHaveTextContent(/already in the list/i);
    finishScanning();
    expect(reviewRows()).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /apply to 1 order\b/i }));
    await waitFor(() => expect(codSetStatus).toHaveBeenCalledTimes(1));
  });

  it('P9: scan 5, remove 2, Apply → only the 3 left are changed', async () => {
    codDb = Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`C${n}`, cod(n)]));
    renderCod('returned');
    await scanAll(['C1', 'C2', 'C3', 'C4', 'C5']);
    finishScanning();
    fireEvent.click(screen.getByRole('button', { name: 'Remove EMD-2025-00002' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove EMD-2025-00004' }));
    expect(reviewRows()).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: /apply to 3 orders/i }));
    await waitFor(() => expect(codSetStatus).toHaveBeenCalledTimes(3));
    expect(codSetStatus.mock.calls.map((c) => c[0])).toEqual(['cod-1', 'cod-3', 'cod-5']);
  });

  it('P10: remove all → Apply is disabled ("Nothing to apply") and nothing is sent', async () => {
    codDb = { A: cod(1), B: cod(2) };
    renderCod('returned');
    await scanAll(['A', 'B']);
    finishScanning();
    fireEvent.click(screen.getByRole('button', { name: 'Remove EMD-2025-00001' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove EMD-2025-00002' }));
    const apply = screen.getByRole('button', { name: /nothing to apply/i });
    expect(apply).toBeDisabled();
    fireEvent.click(apply);
    expect(writes()).toBe(0);
  });

  it('P12: a camera scan and a hardware-scanner code give the same rows', async () => {
    codDb = { A: cod(1), B: cod(2) };
    renderCod('returned');
    for (let i = 0; i < 12; i++) frames.push([{ text: 'https://admin.example/o/A', format: 'qr_code' }]);
    await waitFor(() => expect(scanRows()).toHaveLength(1), { timeout: 3000 });
    await scanAll(['B']);
    expect(scanRows().map((r) => r.textContent)).toEqual([
      expect.stringMatching(/EMD-2025-00002.*becomes "Returned" on Apply/),
      expect.stringMatching(/EMD-2025-00001.*becomes "Returned" on Apply/),
    ]);
  });

  it('P13: Arabic interface → scan rows, review window and results in Arabic, text set right-to-left', async () => {
    codDb = { A: cod(1), B: cod(2, 'returned') };
    renderCod('returned', true);
    await scanAll(['A', 'B']);
    expect(scanRows()[1]).toHaveTextContent('ستتغيّر إلى «مرتجع» عند التطبيق');
    expect(scanRows()[0]).toHaveTextContent('حالته «مرتجع» مسبقاً، بدون تغيير');
    for (const r of scanRows()) expect(r).not.toHaveTextContent('سيتم التحويل');
    finishScanning(/^تم$/);
    // Arabic reads right to left: old status ← new status, never →.
    const pending = reviewRows().find((r) => r.textContent?.includes('EMD-2025-00001'))!;
    expect(pending.textContent).toContain('←');
    expect(pending.textContent).not.toContain('→');
    // The status name is quoted, so «تم التسليم»-style names read as a name, not a verb.
    expect(screen.getByText('راجع قبل تغيير الحالة إلى «مرتجع»')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'إزالة EMD-2025-00001' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /تطبيق على 2/ }));
    await waitFor(() => expect(screen.getByText('تم. يظهر بجانب كل طلب ما حدث.')).toBeInTheDocument());
    const [a, b] = reviewRows();
    expect(a).toHaveTextContent('تم التحديث');
    expect(b).toHaveTextContent('بدون تغيير');
    expect(a.querySelector('[dir="auto"]')).not.toBeNull();
  });
});

// ── Orders list ──────────────────────────────────────────────────────────────────────────────────
describe('M2-09 P11 — orders list status windows use the same scan → review → apply flow', () => {
  const o = (n: number, status: string): Ord => ({
    id: `o-${n}`,
    orderNumber: `EMD-2025-0000${n}`,
    trackingNumber: `99000000000${n}`,
    status,
  });

  it.each([
    ['confirm', 'waiting_for_confirmation', 'confirm'],
    ['approve', 'confirmed_waiting_for_admin_approval', 'approve'],
    ['delivered', 'out_for_delivery', 'delivered'],
    // M1-01 (D-127): was ['failed', 'shipped', 'failedDelivery']; the call is now recordFailedAttempt.
    ['failed', 'shipped', 'recordFailedAttempt'],
    ['failed', 'out_for_delivery', 'recordFailedAttempt'],
  ] as const)('%s: scan writes nothing; Apply calls the action per order', async (kind, status, call) => {
    orders = [o(1, status), o(2, status)];
    const { onApplied } = renderOrders(kind);
    await scanAll(['EMD-2025-00001', '990000000002']);
    expect(writes()).toBe(0);
    finishScanning();
    fireEvent.click(screen.getByRole('button', { name: /apply to 2 orders/i }));
    await waitFor(() => expect(onApplied).toHaveBeenCalled());
    expect(omsCalls[call].mock.calls).toEqual([['o-1'], ['o-2']]);
  });

  it.each([
    ['ready', 'processing', 'ready_to_ship'],
    ['handover', 'ready_to_ship', 'handover'],
  ] as const)('%s: Apply goes through the waybill scan check with the code that was scanned', async (kind, status, action) => {
    orders = [o(1, status)];
    const { onApplied } = renderOrders(kind);
    await scanAll(['990000000001']);
    expect(writes()).toBe(0);
    finishScanning();
    fireEvent.click(screen.getByRole('button', { name: /apply to 1 order\b/i }));
    await waitFor(() => expect(onApplied).toHaveBeenCalled());
    expect(omsCalls.scanShippingTransition).toHaveBeenCalledWith({ code: '990000000001', action });
  });

  it.each([
    ['confirm', 'processing', /not waiting for confirmation/],
    ['approve', 'waiting_for_confirmation', /not waiting for approval/],
    ['ready', 'waiting_for_confirmation', /not waiting to be marked ready to ship/],
    ['handover', 'processing', /not ready to ship/],
    ['delivered', 'ready_to_ship', /not out for delivery/],
    ['failed', 'processing', /not out for delivery/],
  ] as const)('%s: an order in the wrong status → red row at scan time, not in the review', async (kind, status, msg) => {
    orders = [o(1, status)];
    renderOrders(kind);
    await scanAll(['EMD-2025-00001']);
    expect(scanRows()[0]).toHaveAttribute('data-status', 'error');
    expect(scanRows()[0]).toHaveTextContent(msg);
    finishScanning();
    expect(screen.queryByRole('list', { name: /orders to change/i })).toBeNull();
  });

  // Owner report (2026-12-07): "Ready to ship by QR" did nothing on real orders. While the warehouse order
  // waits for shipping details the OMS order already shows Ready to ship, so the scan was a silent "No change".
  it('ready: an order waiting for shipping confirmation (OMS Ready to ship) is sent to the server', async () => {
    orders = [{ ...o(1, 'ready_to_ship'), linkedOutboundOrder: { status: 'waiting_for_shipping_details' } }];
    const { onApplied } = renderOrders('ready');
    await scanAll(['990000000001']);
    finishScanning();
    fireEvent.click(screen.getByRole('button', { name: /apply to 1 order\b/i }));
    await waitFor(() => expect(onApplied).toHaveBeenCalled());
    expect(omsCalls.scanShippingTransition).toHaveBeenCalledWith({ code: '990000000001', action: 'ready_to_ship' });
  });

  it('ready: an order whose warehouse order is already ready → "No change", not sent', async () => {
    orders = [
      { ...o(1, 'ready_to_ship'), linkedOutboundOrder: { status: 'ready_to_ship' } },
      { ...o(2, 'ready_to_ship'), linkedOutboundOrder: { status: 'waiting_for_shipping_method' } },
    ];
    renderOrders('ready');
    await scanAll(['EMD-2025-00001', 'EMD-2025-00002']);
    finishScanning();
    fireEvent.click(screen.getByRole('button', { name: /apply to 2 orders/i }));
    await waitFor(() => expect(omsCalls.scanShippingTransition).toHaveBeenCalledTimes(1));
    expect(omsCalls.scanShippingTransition).toHaveBeenCalledWith({ code: 'EMD-2025-00002', action: 'ready_to_ship' });
  });

  it('ready: an order already out for delivery → red row', async () => {
    orders = [{ ...o(1, 'out_for_delivery'), linkedOutboundOrder: { status: 'shipped' } }];
    renderOrders('ready');
    await scanAll(['EMD-2025-00001']);
    expect(scanRows()[0]).toHaveAttribute('data-status', 'error');
  });

  it('a waybill already handed over → "No change", not sent again', async () => {
    orders = [o(1, 'out_for_delivery'), o(2, 'ready_to_ship')];
    renderOrders('handover');
    await scanAll(['EMD-2025-00001', 'EMD-2025-00002']);
    finishScanning();
    fireEvent.click(screen.getByRole('button', { name: /apply to 2 orders/i }));
    await waitFor(() => expect(omsCalls.scanShippingTransition).toHaveBeenCalledTimes(1));
    expect(omsCalls.scanShippingTransition).toHaveBeenCalledWith({ code: 'EMD-2025-00002', action: 'handover' });
  });

  it('the same order by its order QR and its tracking QR → one row', async () => {
    orders = [o(1, 'waiting_for_confirmation')];
    renderOrders('confirm');
    await scanAll(['EMD-2025-00001', '990000000001']);
    finishScanning();
    expect(reviewRows()).toHaveLength(1);
  });
});

describe('M2-09 P14 — the scan windows keep their props; the pages use the review flow', () => {
  it('OmsOrderScanSearchModal props unchanged', () => {
    const s = source('components/oms/OmsOrderScanSearchModal.tsx');
    for (const p of [
      'open: boolean;',
      'onClose: () => void;',
      'onScan: (scannedText: string) => void | OmsScanResult | Promise<OmsScanResult | void>;',
      'keepOpen?: boolean;',
    ])
      expect(s).toContain(p);
  });
  it.each(['pages/OmsCodReturnsPages.tsx', 'pages/OmsOrdersListPage.tsx'])(
    '%s scans through ScanThenReview, not straight to a status change',
    (file) => {
      const s = source(file);
      expect(s).toContain('<ScanThenReview');
      expect(s).not.toContain('setStatusByScan(');
    },
  );
});

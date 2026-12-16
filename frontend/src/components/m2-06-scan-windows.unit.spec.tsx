// @vitest-environment jsdom
/**
 * M2-06: the three scan windows with a fake camera and a fake decoder, checked the way staff use
 * them: many waybills in a row, repeats, failures, a hardware scanner, no camera.
 */
import '@testing-library/jest-dom/vitest';
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
// Frames arrive at camera speed (~33 ms) and a code must be held 250 ms, so a scan takes ~0.3 s plus
// the lookup; under a loaded test run that can pass the default 1 s wait.
configure({ asyncUtilTimeout: 4000 });
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ── Fake decoder: each detect() call returns the next queued frame result. ─────────────────────
const frames: Array<Array<{ text: string; format: string }>> = [];
vi.mock('../lib/scanner/detector', () => ({
  configureZxing: () => undefined,
  zxingOverrides: () => ({}),
  // A phone camera gives ~30 frames a second (owner 2026-12-16: codes must be held steady to count).
  createBarcodeDetector: async () => ({
    detect: async () => {
      await new Promise((r) => setTimeout(r, 33));
      return frames.shift() ?? [];
    },
  }),
}));

const confirmReturnByScan = vi.fn();
vi.mock('../api/oms', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  OmsReturnsApi: { confirmReturnByScan: (code: string) => confirmReturnByScan(code) },
}));

import { SCAN_PACE } from '../lib/scanner/scan-pace';
import { BarcodeScanModal } from './BarcodeScanModal';
import { ConfirmReturnByScanModal } from './ConfirmReturnByScanModal';
import { OmsOrderScanSearchModal } from './oms/OmsOrderScanSearchModal';

// ── Fake camera ────────────────────────────────────────────────────────────────────────────────
type FakeTrack = { stop: ReturnType<typeof vi.fn>; getCapabilities: () => object; applyConstraints: () => Promise<void> };
let tracks: FakeTrack[] = [];
let getUserMedia: ReturnType<typeof vi.fn>;

function fakeStream() {
  const track: FakeTrack = {
    stop: vi.fn(),
    getCapabilities: () => ({}),
    applyConstraints: async () => undefined,
  };
  tracks.push(track);
  return { getTracks: () => [track], getVideoTracks: () => [track] };
}

beforeEach(() => {
  frames.length = 0;
  tracks = [];
  confirmReturnByScan.mockReset();
  getUserMedia = vi.fn(async () => fakeStream());
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
  Object.defineProperty(HTMLMediaElement.prototype, 'play', { configurable: true, value: async () => undefined });
  Object.defineProperty(HTMLMediaElement.prototype, 'readyState', { configurable: true, get: () => 4 });
  Object.defineProperty(HTMLVideoElement.prototype, 'videoWidth', { configurable: true, get: () => 1920 });
  Object.defineProperty(HTMLVideoElement.prototype, 'videoHeight', { configurable: true, get: () => 1080 });
  // Sounds are not part of the test.
  (window as unknown as { AudioContext?: unknown }).AudioContext = undefined;
  // Short screen times here; the real values are checked in scan-steady / scan-result-screen specs.
  Object.assign(SCAN_PACE, { sameCodeBlockMs: 300, showMs: { ok: 30, warning: 30 }, errorTapGuardMs: 0 });
});

afterEach(() => {
  cleanup();
});

/** One code held in front of the camera (~0.4 s, long enough to count as a steady read). */
const showCode = (text: string, format = 'qr_code', n = 12) => {
  for (let i = 0; i < n; i++) frames.push([{ text, format }]);
};
const resultScreen = () => screen.queryByTestId('scan-result-screen');
/** Red results wait for "Scan next". */
const scanNext = () =>
  waitFor(() => {
    const b = screen.queryByRole('button', { name: /scan next/i });
    if (b) fireEvent.click(b);
    expect(resultScreen()).toBeNull();
  });
/** The waybill is taken away from the camera before the next one is shown (a held code counts once). */
// 1.2 s, in short steps so React applies each update on the way (one long act() would hold the
// result screen's own "close" until the end, keeping the camera paused the whole time). Frames queued
// before a result screen are read after it closes, as if the code were still held; a person puts a
// parcel down and picks the next one up in no less than that.
const takeAway = async () => {
  for (let i = 0; i < 24; i++) await act(() => new Promise((r) => setTimeout(r, 50)));
};
const scanList = () => screen.getByRole('list', { name: /scanned/i });
const rows = () => within(scanList()).queryAllByRole('listitem');
const typeAndEnter = (text: string) => {
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: text } });
  fireEvent.submit(input.closest('form')!);
};

describe('M2-06 C — order scan window (waybill status scan, keepOpen)', () => {
  const renderOrderScan = (onScan: (code: string) => unknown, props: Record<string, unknown> = {}) =>
    render(
      <OmsOrderScanSearchModal open keepOpen onClose={() => undefined} onScan={onScan as never} {...props} />,
    );

  it('C1: 10 waybills in a row → 10 rows, newest first, and the camera is opened only once', async () => {
    const onScan = vi.fn(async (code: string) => ({ ok: true, message: `${code} — ready to ship` }));
    renderOrderScan(onScan);
    for (let i = 1; i <= 10; i++) {
      showCode(`EMD-2025-0000${i}`);
      await waitFor(() => expect(onScan).toHaveBeenCalledTimes(i));
    }
    await waitFor(() => expect(rows()).toHaveLength(10));
    expect(rows()[0]).toHaveTextContent('EMD-2025-000010 — ready to ship');
    expect(rows()[9]).toHaveTextContent('EMD-2025-00001 — ready to ship');
    expect(screen.getByText(/10 recorded/)).toBeTruthy();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  }, 20_000); // each waybill is held ~0.4 s and gets its result screen, as on a phone

  it('C2: a waybill held in view is read once; shown again later → "already scanned", not recorded twice', async () => {
    // Held in front of the camera for several frames: one scan.
    const held = vi.fn(async () => ({ ok: true, message: 'held' }));
    const v = renderOrderScan(held);
    showCode('EMD-2025-00555', 'qr_code', 20);
    await waitFor(() => expect(rows()).toHaveLength(1));
    await takeAway();
    expect(held).toHaveBeenCalledTimes(1);
    expect(rows()[0]).not.toHaveTextContent(/already scanned/i);
    v.unmount();

    const onScan = vi.fn(async (code: string) => ({ ok: true, message: `${code} — ready to ship` }));
    renderOrderScan(onScan);
    showCode('EMD-2025-00001');
    await waitFor(() => expect(rows()).toHaveLength(1));
    await takeAway();
    showCode('EMD-2025-00001');
    await waitFor(() => expect(within(rows()[0]).getByText(/already scanned/i)).toBeTruthy());
    await takeAway();
    showCode('https://emdad.example/track/emd-2025-00001');
    await takeAway();
    expect(rows()).toHaveLength(1);
    expect(onScan).toHaveBeenCalledTimes(1);
  }, 20_000);

  it('C3: a waybill shows two QRs (order + tracking) side by side → one scan per waybill, whichever QR is read first', async () => {
    const onScan = vi.fn(async (code: string) => ({ ok: true, message: `${code} confirmed` }));
    renderOrderScan(onScan);
    const waybill = (order: string, awb: string) => {
      // The decoder may list the two codes in either order from one frame to the next.
      for (let i = 0; i < 12; i++) {
        // 24 mm QRs 1.6 mm apart, ~110 px wide in the frame.
        const pair = [
          { text: order, format: 'qr_code', box: { x: 500 + i, y: 400, width: 110, height: 110 } },
          { text: awb, format: 'qr_code', box: { x: 617 + i, y: 400, width: 110, height: 110 } },
        ];
        frames.push(i % 2 ? pair.reverse() : pair);
      }
    };
    waybill('EMD-2099-00001', '990000000001');
    await waitFor(() => expect(rows()).toHaveLength(1));
    await takeAway();
    expect(onScan).toHaveBeenCalledTimes(1);

    waybill('EMD-2099-00002', '990000000002');
    await waitFor(() => expect(rows()).toHaveLength(2));
    await takeAway();
    expect(onScan).toHaveBeenCalledTimes(2);
  }, 20_000);

  it('C4: a failed lookup → red row with the message, and scanning goes on', async () => {
    const onScan = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, message: 'Order not found' })
      .mockResolvedValueOnce({ ok: true, message: 'EMD-2025-00002 — ready to ship' });
    renderOrderScan(onScan);
    showCode('EMD-2025-00404');
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(rows()[0]).toHaveAttribute('data-status', 'error');
    expect(rows()[0]).toHaveTextContent('Order not found');
    await scanNext();
    showCode('EMD-2025-00002');
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(rows()[0]).toHaveAttribute('data-status', 'ok');
  });

  it('C5: the handler throws → red row, the camera keeps running (not restarted)', async () => {
    const onScan = vi
      .fn()
      .mockRejectedValueOnce(new Error('Network down'))
      .mockResolvedValueOnce({ ok: true, message: 'ok' });
    renderOrderScan(onScan);
    showCode('EMD-2025-00001');
    await waitFor(() => expect(rows()[0]).toHaveTextContent('Network down'));
    await scanNext();
    showCode('EMD-2025-00002');
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(tracks[0].stop).not.toHaveBeenCalled();
  });

  it('C7: a hardware scanner (typed code + Enter) → one scan; two fast scans are both kept', async () => {
    let release: () => void = () => undefined;
    const onScan = vi
      .fn()
      .mockImplementationOnce(
        (code: string) => new Promise((r) => (release = () => r({ ok: true, message: `${code} done` }))),
      )
      .mockImplementation(async (code: string) => ({ ok: true, message: `${code} done` }));
    renderOrderScan(onScan);
    typeAndEnter('EMD-2025-00077');
    typeAndEnter('EMD-2025-00078'); // second code arrives while the first is still being recorded
    await waitFor(() => expect(onScan).toHaveBeenCalledTimes(1)); // the first is in progress
    await act(async () => release());
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(onScan.mock.calls.map((c) => c[0])).toEqual(['EMD-2025-00077', 'EMD-2025-00078']);
    expect(rows()[0]).toHaveTextContent('EMD-2025-00078 done');
  });

  it('C8: closing and opening again → a new, empty list', async () => {
    const onScan = vi.fn(async () => ({ ok: true, message: 'ok' }));
    const view = renderOrderScan(onScan);
    showCode('EMD-2025-00001');
    await waitFor(() => expect(rows()).toHaveLength(1));
    view.rerender(<OmsOrderScanSearchModal open={false} keepOpen onClose={() => undefined} onScan={onScan} />);
    view.rerender(<OmsOrderScanSearchModal open keepOpen onClose={() => undefined} onScan={onScan} />);
    await waitFor(() => expect(rows()).toHaveLength(0));
  });

  it('D2: keepOpen = false (search one order) → closes after one scan, as today', async () => {
    const onScan = vi.fn();
    const onClose = vi.fn();
    render(<OmsOrderScanSearchModal open onClose={onClose} onScan={onScan} />);
    showCode('EMD-2025-00001');
    await waitFor(() => expect(onScan).toHaveBeenCalledWith('EMD-2025-00001'));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1), { timeout: 2000 });
  });

  it('D3: camera permission denied → clear message, typing still works', async () => {
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }));
    const onScan = vi.fn(async () => ({ ok: true, message: 'ok' }));
    renderOrderScan(onScan);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/camera.*(allow|permission)/i));
    typeAndEnter('EMD-2025-00001');
    await waitFor(() => expect(onScan).toHaveBeenCalledWith('EMD-2025-00001'));
  });

  it('D3: no camera API (plain http page) → says the page must be https, typing still works', async () => {
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined });
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: false });
    const onScan = vi.fn(async () => ({ ok: true, message: 'ok' }));
    renderOrderScan(onScan);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/https/i));
    typeAndEnter('EMD-2025-00001');
    await waitFor(() => expect(onScan).toHaveBeenCalled());
  });

  it('D4: closed while the camera is starting → the camera is stopped when it arrives', async () => {
    let resolveStream: (s: unknown) => void = () => undefined;
    getUserMedia.mockImplementationOnce(() => new Promise((r) => (resolveStream = r)));
    const onScan = vi.fn();
    const view = renderOrderScan(onScan);
    view.rerender(<OmsOrderScanSearchModal open={false} keepOpen onClose={() => undefined} onScan={onScan} />);
    await act(async () => resolveStream(fakeStream()));
    await waitFor(() => expect(tracks[0].stop).toHaveBeenCalled());
  });

  it('D4: closing the window stops the camera', async () => {
    const onScan = vi.fn();
    const view = renderOrderScan(onScan);
    await waitFor(() => expect(tracks).toHaveLength(1));
    view.unmount();
    expect(tracks[0].stop).toHaveBeenCalled();
  });
});

describe('M2-06 C — return confirmation window', () => {
  const ok = (code: string) => ({
    action: 'confirmed',
    orderNumber: code,
    returnNumber: `RET-${code}`,
    clientName: 'Test Client',
    message: 'Confirmed & restocked.',
  });

  it('two different waybills → two rows; the same one again → no second confirmation', async () => {
    confirmReturnByScan.mockImplementation(async (code: string) => ok(code));
    render(<ConfirmReturnByScanModal open onClose={() => undefined} />);
    showCode('EMD-2025-00001');
    await waitFor(() => expect(rows()).toHaveLength(1));
    showCode('EMD-2025-00002');
    await waitFor(() => expect(rows()).toHaveLength(2));
    await takeAway();
    showCode('EMD-2025-00001');
    await waitFor(() => expect(within(rows()[0]).getByText(/already scanned/i)).toBeTruthy());
    expect(rows()).toHaveLength(2);
    expect(confirmReturnByScan).toHaveBeenCalledTimes(2);
  }, 20_000);

  it('a code arriving while the previous one is being confirmed is not lost', async () => {
    let release: () => void = () => undefined;
    confirmReturnByScan
      .mockImplementationOnce((code: string) => new Promise((r) => (release = () => r(ok(code)))))
      .mockImplementation(async (code: string) => ok(code));
    render(<ConfirmReturnByScanModal open onClose={() => undefined} />);
    typeAndEnter('EMD-2025-00001');
    typeAndEnter('EMD-2025-00002');
    await waitFor(() => expect(confirmReturnByScan).toHaveBeenCalledTimes(1)); // the first is in progress
    await act(async () => release());
    await waitFor(() => expect(confirmReturnByScan).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(rows()).toHaveLength(2));
  });

  it('a URL waybill payload is confirmed by its code', async () => {
    confirmReturnByScan.mockImplementation(async (code: string) => ok(code));
    render(<ConfirmReturnByScanModal open onClose={() => undefined} />);
    showCode('https://emdad.example/track/EMD-2025-00003');
    await waitFor(() => expect(confirmReturnByScan).toHaveBeenCalledWith('EMD-2025-00003'));
  });
});

describe('M2-06 — product scan window (one product)', () => {
  it('live camera reads by itself (no "Scan now" tap needed) and closes after one scan', async () => {
    const onScan = vi.fn();
    const onClose = vi.fn();
    render(<BarcodeScanModal open onClose={onClose} onScan={onScan} />);
    showCode('BAR-3KQZTX7P-MNBVCXZA', 'code_128');
    await waitFor(() => expect(onScan).toHaveBeenCalledWith('BAR-3KQZTX7P-MNBVCXZA'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onScan).toHaveBeenCalledTimes(1);
  });

  it('shows a wide, barcode-shaped aiming guide; the waybill windows keep the square one for QR codes', async () => {
    const guide = () => document.querySelector('[data-scan-guide]')?.getAttribute('data-scan-guide');
    render(<BarcodeScanModal open onClose={() => undefined} onScan={() => undefined} />);
    await waitFor(() => expect(guide()).toBe('barcode'));
    cleanup();
    render(<OmsOrderScanSearchModal open keepOpen onClose={() => undefined} onScan={() => undefined} />);
    await waitFor(() => expect(guide()).toBe('qr'));
  });

  it('asks the camera for its sharpest picture (4K), while the waybill windows stay at 1080p', async () => {
    render(<BarcodeScanModal open onClose={() => undefined} onScan={() => undefined} />);
    await waitFor(() => expect(getUserMedia).toHaveBeenCalled());
    expect(getUserMedia.mock.calls[0][0].video.width).toEqual({ ideal: 3840 });
    cleanup();
    getUserMedia.mockClear();
    render(<OmsOrderScanSearchModal open keepOpen onClose={() => undefined} onScan={() => undefined} />);
    await waitFor(() => expect(getUserMedia).toHaveBeenCalled());
    expect(getUserMedia.mock.calls[0][0].video.width).toEqual({ ideal: 1920 });
  });
});

describe('Barcode window — live camera only (photo option removed)', () => {
  it('has no file input and no photo button, in either language', () => {
    render(<BarcodeScanModal open onClose={() => undefined} onScan={() => undefined} />);
    expect(document.querySelector('input[type="file"]')).toBeNull();
    expect(screen.queryByRole('button', { name: /photo|صورة/i })).toBeNull();
    expect(document.body.textContent).not.toMatch(/photo|صورة/i);
  });

  it('starts the camera as soon as it opens, with a Stop toggle that stops and restarts it', async () => {
    render(<BarcodeScanModal open onClose={() => undefined} onScan={() => undefined} />);
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: /stop live camera/i }));
    await waitFor(() => expect(tracks[0].stop).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: /use live camera/i }));
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2));
  });

  it('a decoded hit calls onScan once and closes once', async () => {
    const onScan = vi.fn();
    const onClose = vi.fn();
    render(<BarcodeScanModal open onClose={onClose} onScan={onScan} />);
    showCode('  6291041500213 ', 'ean_13');
    showCode('6291041500213', 'ean_13');
    await waitFor(() => expect(onScan).toHaveBeenCalledWith('6291041500213'));
    await takeAway();
    expect(onScan).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a blocked camera is reported through onCameraError', async () => {
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'NotAllowedError' }));
    const onCameraError = vi.fn();
    render(<BarcodeScanModal open onClose={() => undefined} onScan={() => undefined} onCameraError={onCameraError} />);
    await waitFor(() => expect(onCameraError).toHaveBeenCalledWith(expect.stringMatching(/blocked/i)));
  });
});

describe('Owner 2026-12-16 — full-screen result after every scan; the camera waits for it', () => {
  const renderOrderScan = (onScan: (code: string) => unknown) =>
    render(<OmsOrderScanSearchModal open keepOpen onClose={() => undefined} onScan={onScan as never} />);

  it('W1: a recorded waybill → green screen with the order number, the result, and the running count', async () => {
    const onScan = vi.fn(async () => ({ ok: true, message: 'OMS-1 — will be set to Delivered', headline: 'Added to the list', code: 'OMS-1', detail: 'Out for delivery → Delivered' }));
    renderOrderScan(onScan);
    showCode('OMS-1');
    await waitFor(() => expect(resultScreen()).toHaveAttribute('data-tone', 'ok'));
    expect(resultScreen()).toHaveTextContent('Added to the list');
    expect(resultScreen()).toHaveTextContent('OMS-1');
    expect(resultScreen()).toHaveTextContent('Out for delivery → Delivered');
    expect(screen.getByTestId('scan-result-tally')).toHaveTextContent('1');
    await waitFor(() => expect(resultScreen()).toBeNull()); // green closes by itself
  });

  it('W2: the same waybill again later → amber "Already scanned" screen, never green; its row keeps its result with an "already scanned" badge', async () => {
    const onScan = vi.fn(async (code: string) => ({ ok: true, message: `${code} ok` }));
    renderOrderScan(onScan);
    showCode('OMS-2');
    await waitFor(() => expect(rows()).toHaveLength(1));
    await takeAway();
    showCode('OMS-2');
    await waitFor(() => expect(resultScreen()).toHaveAttribute('data-tone', 'warning'));
    expect(resultScreen()).toHaveTextContent(/already scanned/i);
    // Owner 2026-12-16: the client read "already scanned … will be set to …" as a contradiction.
    // The amber screen only says it is in the list and needs no second scan.
    expect(resultScreen()).toHaveTextContent('This waybill is already in the list. No need to scan it again.');
    expect(resultScreen()).not.toHaveTextContent('OMS-2 ok');
    expect(rows()[0]).toHaveAttribute('data-status', 'ok');
    expect(within(rows()[0]).getByText(/already scanned/i)).toBeInTheDocument();
    expect(onScan).toHaveBeenCalledTimes(1);
  }, 20_000);

  it('W3: a failed waybill → red screen that stays; codes shown meanwhile are NOT read; after "Scan next" they are', async () => {
    const onScan = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, message: 'OMS-404 is not out for delivery.' })
      .mockResolvedValue({ ok: true, message: 'ok' });
    renderOrderScan(onScan);
    showCode('OMS-404');
    await waitFor(() => expect(resultScreen()).toHaveAttribute('data-tone', 'error'));
    // The chip shows OMS-404; the reason is not repeated with it.
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Is not out for delivery.');
    showCode('OMS-5', 'qr_code', 20); // he keeps scanning without looking
    await takeAway();
    expect(onScan).toHaveBeenCalledTimes(1);
    expect(resultScreen()).toHaveAttribute('data-tone', 'error');
    await scanNext();
    showCode('OMS-5');
    await waitFor(() => expect(onScan).toHaveBeenCalledTimes(2));
  }, 20_000);

  it('W4: sweeping the phone across parcels (each in view for 2 frames) records nothing', async () => {
    const onScan = vi.fn(async () => ({ ok: true, message: 'ok' }));
    renderOrderScan(onScan);
    for (const c of ['OMS-11', 'OMS-12', 'OMS-13', 'OMS-14']) showCode(c, 'qr_code', 2);
    await takeAway();
    expect(onScan).not.toHaveBeenCalled();
    expect(resultScreen()).toBeNull();
  });

  it('W5: the order search (one order) closes after the scan and shows no result screen', async () => {
    const onClose = vi.fn();
    render(<OmsOrderScanSearchModal open onClose={onClose} onScan={async () => undefined} />);
    showCode('OMS-21');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(resultScreen()).toBeNull();
  });

  it('W6: return window — received (green), received before (amber), not returnable (red)', async () => {
    confirmReturnByScan
      .mockResolvedValueOnce({ action: 'confirmed', orderNumber: 'OMS-31', message: '' })
      .mockResolvedValueOnce({ action: 'already_completed', orderNumber: 'OMS-32', message: '' })
      .mockRejectedValueOnce(new Error('Order OMS-33 is not waiting for a return.'));
    render(<ConfirmReturnByScanModal open onClose={() => undefined} isArabic={false} />);
    showCode('OMS-31');
    await waitFor(() => expect(resultScreen()).toHaveAttribute('data-tone', 'ok'));
    expect(resultScreen()).toHaveTextContent('Return received');
    await waitFor(() => expect(resultScreen()).toBeNull());
    showCode('OMS-32');
    await waitFor(() => expect(resultScreen()).toHaveAttribute('data-tone', 'warning'));
    expect(resultScreen()).toHaveTextContent('Already received');
    await waitFor(() => expect(resultScreen()).toBeNull());
    showCode('OMS-33');
    await waitFor(() => expect(resultScreen()).toHaveAttribute('data-tone', 'error'));
    expect(resultScreen()).toHaveTextContent('not waiting for a return');
  }, 20_000);
});

describe('M2-06 D1 — the pages that use the windows do not change', () => {
  const src = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
  it.each([
    ['./BarcodeScanModal.tsx', ['open: boolean;', 'onClose: () => void;', 'onScan: (text: string) => void;', 'onCameraError?: (message: string) => void;']],
    [
      './oms/OmsOrderScanSearchModal.tsx',
      [
        'open: boolean;',
        'onClose: () => void;',
        // Widened 2026-12-16 (a page may answer at once); every existing page still fits.
        'onScan: (scannedText: string) => void | OmsScanResult | Promise<OmsScanResult | void>;',
        'isArabic?: boolean;',
        'keepOpen?: boolean;',
        'title?: string;',
        'hint?: string;',
        'submitLabel?: string;',
      ],
    ],
    ['./ConfirmReturnByScanModal.tsx', ['open: boolean;', 'onClose: () => void;', 'isArabic?: boolean;', 'onRefreshNeeded?: () => void;']],
  ])('%s keeps its props', (file, props) => {
    const s = src(file);
    for (const p of props) expect(s).toContain(p);
  });
});

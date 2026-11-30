/**
 * M2-06: scanning must be fast and work at a normal distance, read every format correctly, and
 * keep every consecutive scan in a list.
 * Client: "استبدال مكتبة الـ QR بمكتبة أسهل، وعند مسح عدة طلبيات متتالية يتم تجميعها وعرضها تحت بعضها".
 * Complaint relayed by the team: the phone has to be held very close before the code is read.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { beforeAll, describe, expect, it } from 'vitest';

import { cameraConstraints, focusAdvanced, torchSupported, zoomRange } from './camera';
import { configureZxing, createBarcodeDetector, type ScanDetector, zxingOverrides } from './detector';
import { ORDER_SCAN_FORMATS, PRODUCT_LIVE_FORMATS, PRODUCT_PHOTO_FORMATS } from './formats';
import { addScanToList, SCAN_LIST_LIMIT, type ScanRow } from './scan-list';
import { canonicalBarcode, cleanScanText } from './scan-text';
import { HOLD_MS, pickNewCode, type SeenCode } from './scan-hold';
import { blockCdnFetch, installImageData, localZxingWasm, printedCode, waybillFrame } from './test-frames.spec';

const ORDER = 'EMD-2025-00001'; // real order-number shape (all 9,827 orders)
const BABEL_AWB = '123456789012'; // real Babel AWB shape: 12 digits

let blocked: string[] = [];
let detector: ScanDetector;

beforeAll(async () => {
  installImageData();
  blocked = blockCdnFetch();
  configureZxing({ wasmBinary: localZxingWasm() });
  detector = await createBarcodeDetector(ORDER_SCAN_FORMATS, { native: false });
}, 60_000);

const read = async (img: ImageData, d: ScanDetector = detector) => (await d.detect(img)).map((h) => h.text);

describe('M2-06 A — reads fast and from a normal distance', () => {
  it.each([20, 28, 35])(
    'A1: the 24 mm waybill QR at %i cm, full 1080p frame → read',
    async (cm) => {
      expect(await read(waybillFrame(ORDER, cm))).toEqual([ORDER]);
    },
    30_000,
  );

  it('A2: both waybill QRs side by side (1.6 mm apart) → the order number or the AWB, never a mix', async () => {
    const frame = waybillFrame(ORDER, 28, { neighbours: [{ text: BABEL_AWB, offsetMm: 25.6 }] });
    const texts = await read(frame);
    expect(texts.length).toBeGreaterThan(0);
    for (const t of texts) expect([ORDER, BABEL_AWB]).toContain(t);
  }, 30_000);

  it.each([
    ['rotated 20°', { rotationDeg: 20 }],
    ['blurred', { blur: 2 }],
    ['low contrast', { paper: 200, ink: 95 }],
  ] as const)('A3: a %s label at 28 cm → read', async (_label, opts) => {
    expect(await read(waybillFrame(ORDER, 28, opts))).toEqual([ORDER]);
  }, 30_000);

  it('A4: the camera asks for 1080p, the back camera, no audio', () => {
    const c = cameraConstraints('environment');
    expect(c.audio).toBe(false);
    const v = c.video as MediaTrackConstraints;
    expect(v.facingMode).toEqual({ ideal: 'environment' });
    expect(v.width).toEqual({ ideal: 1920 });
    expect(v.height).toEqual({ ideal: 1080 });
    expect((cameraConstraints('user').video as MediaTrackConstraints).facingMode).toEqual({ ideal: 'user' });
  });

  it('A4: product barcodes (bars ~0.25 mm on the app label) ask for 4K, so they read at 20-30 cm, not only at 15 cm', () => {
    const v = cameraConstraints('environment', 'fine').video as MediaTrackConstraints;
    expect(v.width).toEqual({ ideal: 3840 });
    expect(v.height).toEqual({ ideal: 2160 });
    expect(v.facingMode).toEqual({ ideal: 'environment' });
  });

  it('A4: continuous focus, torch and zoom only when the camera supports them', () => {
    expect(focusAdvanced({ focusMode: ['manual', 'continuous'] } as MediaTrackCapabilities)).toEqual([
      { focusMode: 'continuous' },
    ]);
    expect(focusAdvanced({ focusMode: ['manual'] } as MediaTrackCapabilities)).toEqual([]);
    expect(focusAdvanced({} as MediaTrackCapabilities)).toEqual([]);
    expect(torchSupported({ torch: true } as MediaTrackCapabilities)).toBe(true);
    expect(torchSupported({} as MediaTrackCapabilities)).toBe(false);
    expect(zoomRange({ zoom: { min: 1, max: 8, step: 0.1 } } as MediaTrackCapabilities)).toEqual({
      min: 1,
      max: 8,
      step: 0.1,
    });
    expect(zoomRange({ zoom: { min: 1, max: 1 } } as MediaTrackCapabilities)).toBeNull();
    expect(zoomRange({} as MediaTrackCapabilities)).toBeNull();
  });

  it('A4: no window reads only a cropped square any more', () => {
    for (const f of [
      '../../components/BarcodeScanModal.tsx',
      '../../components/oms/OmsOrderScanSearchModal.tsx',
      '../../components/ConfirmReturnByScanModal.tsx',
    ]) {
      const src = readFileSync(fileURLToPath(new URL(f, import.meta.url)), 'utf8');
      expect(src).not.toMatch(/qrbox|aspectRatio|html5-qrcode/);
      expect(src).toContain('useBarcodeCamera');
    }
  });

  it('A5: a 1080p frame is decoded in under 250 ms once warmed up', async () => {
    const frame = waybillFrame(ORDER, 28);
    await read(frame);
    const times: number[] = [];
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      await read(frame);
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    expect(times[1]).toBeLessThan(250);
  }, 30_000);
});

describe('M2-06 B — reads correctly', () => {
  it.each([
    ['QRCode', ORDER, ORDER],
    ['Code128', 'BAR-3KQZTX7P-MNBVCXZA', 'BAR-3KQZTX7P-MNBVCXZA'], // real product barcode shape
    ['Code39', 'LOC-A-01', 'LOC-A-01'],
    ['EAN13', '6291041500213', '6291041500213'],
    ['EAN8', '96385074', '96385074'],
    ['UPCA', '036000291452', '036000291452'],
    ['UPCE', '01234565', '01234565'],
    ['ITF', '12345678901231', '12345678901231'],
  ] as const)('B1: %s "%s" → "%s"', async (format, text, expected) => {
    expect(await read(await printedCode(text, format))).toEqual([expected]);
  }, 30_000);

  it('B2: a 12-digit Babel AWB stays exactly 12 digits, whatever symbology it is printed in', async () => {
    expect(await read(await printedCode(BABEL_AWB, 'Code128'))).toEqual([BABEL_AWB]);
    // A valid UPC-A of 12 digits must not come back as a 13-digit EAN with a leading 0.
    expect(await read(await printedCode('036000291452', 'UPCA'))).toEqual(['036000291452']);
    expect(canonicalBarcode({ format: 'ean_13', text: '0036000291452' }, ORDER_SCAN_FORMATS)).toEqual({
      format: 'upc_a',
      text: '036000291452',
    });
    // UPC-E comes back as the 8 digits printed on the box, not expanded.
    expect(await read(await printedCode('04252614', 'UPCE'))).toEqual(['04252614']);
    expect(await read(await printedCode('12345670', 'UPCE'))).toEqual(['12345670']);
    // A real EAN-13 that does not start with 0 is left alone.
    expect(canonicalBarcode({ format: 'ean_13', text: '6291041500213' }, ORDER_SCAN_FORMATS).text).toBe(
      '6291041500213',
    );
  }, 30_000);

  it.each([
    ['12345', 'Code128'],
    ['1234567', 'Code128'],
    ['9AB1C2D3E4F5A6B7C8D9E0F1A2B3C4D5', 'QRCode'], // Sila 32-character code
  ] as const)('B2: real Sila code "%s" (%s) → unchanged', async (text, format) => {
    expect(await read(await printedCode(text, format))).toEqual([text]);
  }, 30_000);

  it.each([
    ['https://emdad.example/track/EMD-123', 'EMD-123'],
    ['https://emdad.example/track/EMD-123/', 'EMD-123'],
    ['https://x.example/t/EMD%2D9', 'EMD-9'],
    ['  EMD-2025-00001\n', 'EMD-2025-00001'],
    ['\tBAR-1\r\n', 'BAR-1'],
    ['', ''],
    ['   ', ''],
    ['not a url: http//x', 'not a url: http//x'],
  ])('B3: cleanScanText(%j) → %j', (raw, expected) => {
    expect(cleanScanText(raw)).toBe(expected);
  });

  it('B4: format lists are the same as today', () => {
    expect([...ORDER_SCAN_FORMATS].sort()).toEqual(
      ['code_128', 'code_39', 'ean_13', 'ean_8', 'itf', 'qr_code', 'upc_a', 'upc_e'].sort(),
    );
    // Product scanner: live camera reads 1D product codes only (no QR), as today.
    expect([...PRODUCT_LIVE_FORMATS].sort()).toEqual(
      ['code_128', 'code_39', 'ean_13', 'ean_8', 'itf', 'upc_a', 'upc_e'].sort(),
    );
    // Photos and uploaded files try every format, as today.
    expect(PRODUCT_PHOTO_FORMATS).toContain('qr_code');
    expect(PRODUCT_PHOTO_FORMATS).toContain('data_matrix');
  });

  it('B4: the product scanner reads a 1D product code from a photo', async () => {
    const photo = await createBarcodeDetector(PRODUCT_PHOTO_FORMATS, { native: false });
    expect(await read(await printedCode('BAR-3KQZTX7P-MNBVCXZA', 'Code128'), photo)).toEqual([
      'BAR-3KQZTX7P-MNBVCXZA',
    ]);
  }, 30_000);
});

describe('M2-06 C — the list of consecutive scans', () => {
  const row = (code: string, ok = true, message = `${code} — ready to ship`): ScanRow => ({
    key: cleanScanText(code).toLowerCase(),
    code: cleanScanText(code),
    ok,
    message,
    at: 0,
  });

  it('C1: 10 different codes → 10 rows, newest first', () => {
    let list: ScanRow[] = [];
    for (let i = 1; i <= 10; i++) list = addScanToList(list, row(`EMD-2025-0000${i}`)).list;
    expect(list).toHaveLength(10);
    expect(list[0].code).toBe('EMD-2025-000010');
    expect(list[9].code).toBe('EMD-2025-00001');
  });

  it('C2/C3: the same code again (other case, or as a URL) → still one row, marked "already scanned"', () => {
    let list = addScanToList([], row('EMD-2025-00001')).list;
    list = addScanToList(list, row('EMD-2025-00002')).list;
    for (const again of ['EMD-2025-00001', 'emd-2025-00001', 'https://emdad.example/track/EMD-2025-00001']) {
      const r = addScanToList(list, row(again));
      expect(r.duplicate).toBe(true);
      list = r.list;
      expect(list).toHaveLength(2);
      expect(list[0].code).toBe('EMD-2025-00001');
      expect(list[0].duplicate).toBe(true);
      // The first result is kept, not replaced by the repeat.
      expect(list[0].message).toBe('EMD-2025-00001 — ready to ship');
    }
  });

  it('C2: a code that failed before can be tried again', () => {
    let list = addScanToList([], row('EMD-2025-00009', false, 'Order not found')).list;
    const r = addScanToList(list, row('EMD-2025-00009', true, 'EMD-2025-00009 — ready to ship'));
    expect(r.duplicate).toBe(false);
    list = r.list;
    expect(list).toHaveLength(1);
    expect(list[0].ok).toBe(true);
  });

  it('C4: a failed lookup is kept as a red row with its message', () => {
    const { list } = addScanToList([], row('EMD-2025-00404', false, 'Order not found'));
    expect(list[0]).toMatchObject({ ok: false, message: 'Order not found' });
  });

  it('C6: 535 scans (largest real burst) are all kept; the list stops at the limit', () => {
    expect(SCAN_LIST_LIMIT).toBeGreaterThanOrEqual(1000);
    let list: ScanRow[] = [];
    const t0 = performance.now();
    for (let i = 0; i < 535; i++) list = addScanToList(list, row(`EMD-2025-${String(i).padStart(5, '0')}`)).list;
    expect(performance.now() - t0).toBeLessThan(500);
    expect(list).toHaveLength(535);
    for (let i = 535; i < SCAN_LIST_LIMIT + 10; i++)
      list = addScanToList(list, row(`EMD-2025-${String(i).padStart(5, '0')}`)).list;
    expect(list).toHaveLength(SCAN_LIST_LIMIT);
    expect(list[0].code).toBe(`EMD-2025-${String(SCAN_LIST_LIMIT + 9).padStart(5, '0')}`);
  });
});

describe('M2-06 D5 — nothing is downloaded from a CDN', () => {
  it('the decoder ran in these tests without any network request', () => {
    expect(blocked).toEqual([]);
  });

  it('in the app, the .wasm file is served from our own build', () => {
    const o = zxingOverrides({ wasmUrl: '/assets/zxing_reader-abc.wasm' });
    expect(o.locateFile?.('zxing_reader.wasm', 'https://fastly.jsdelivr.net/npm/zxing-wasm/')).toBe(
      '/assets/zxing_reader-abc.wasm',
    );
    const src = readFileSync(fileURLToPath(new URL('./detector.ts', import.meta.url)), 'utf8');
    expect(src).toContain("zxing-wasm/reader/zxing_reader.wasm?url");
    expect(src).not.toMatch(/jsdelivr|unpkg/);
  });
});

describe('M2-06 C3 — one waybill, two QRs: one scan', () => {
  // A 24 mm QR seen at ~30 cm is about 110 px wide in a 1080p frame; the two QRs are 1.6 mm (~7 px) apart.
  const box = (x: number, y = 400, w = 110) => ({ x, y, width: w, height: w });
  const hit = (text: string, b?: ReturnType<typeof box>) => ({ text, format: 'qr_code', box: b });

  it('the second QR beside the first is the same waybill, in any order and over many frames', () => {
    let recent: SeenCode[] = [];
    const reported: string[] = [];
    const frames = [
      [hit('EMD-2099-00001', box(500)), hit('990000000001', box(617))],
      [hit('990000000001', box(618)), hit('EMD-2099-00001', box(501))],
      [hit('990000000001', box(619))], // only the tracking QR decoded in this frame
      [hit('EMD-2099-00001', box(503)), hit('990000000001', box(620))],
    ];
    frames.forEach((f, i) => {
      const r = pickNewCode(f, recent, 1000 + i * 60);
      recent = r.recent;
      if (r.report) reported.push(r.report.text);
    });
    expect(reported).toEqual(['EMD-2099-00001']);
  });

  it('the next waybill coming into view while the last one is still there is read, not swallowed', () => {
    let recent: SeenCode[] = [];
    const reported: string[] = [];
    const frames = [
      [hit('EMD-2099-00001', box(300)), hit('990000000001', box(417))],
      // waybill 2 slides in on the right, waybill 1 still in view
      [hit('EMD-2099-00001', box(250)), hit('990000000001', box(367)), hit('EMD-2099-00002', box(1100)), hit('990000000002', box(1217))],
      [hit('990000000002', box(900)), hit('EMD-2099-00002', box(783))],
    ];
    frames.forEach((f, i) => {
      const r = pickNewCode(f, recent, 1000 + i * 60);
      recent = r.recent;
      if (r.report) reported.push(r.report.text);
    });
    // Waybill 2 is read once, by either of its two QRs (both lead to the same order).
    expect(reported).toHaveLength(2);
    expect(reported[0]).toBe('EMD-2099-00001');
    expect(['EMD-2099-00002', '990000000002']).toContain(reported[1]);
  });

  it('without positions (some decoders) it behaves as before: same code held = once, a different code = new', () => {
    let recent: SeenCode[] = [];
    const reported: string[] = [];
    for (const [i, f] of [[hit('A-1')], [hit('A-1')], [hit('B-2')]].entries()) {
      const r = pickNewCode(f, recent, 1000 + i * 60);
      recent = r.recent;
      if (r.report) reported.push(r.report.text);
    }
    expect(reported).toEqual(['A-1', 'B-2']);
  });

  it('a code out of view for longer than the hold time counts again (the list then marks it "already scanned")', () => {
    let r = pickNewCode([hit('A-1', box(500))], [], 1000);
    r = pickNewCode([], r.recent, 1100);
    r = pickNewCode([hit('A-1', box(500))], r.recent, 1000 + HOLD_MS + 200);
    expect(r.report?.text).toBe('A-1');
  });
});

describe('M2-06 C3 — parcels side by side: only the one aimed at', () => {
  const box = (x: number, y = 485, w = 110) => ({ x, y, width: w, height: w });
  const hit = (text: string, b: ReturnType<typeof box>) => ({ text, format: 'qr_code', box: b });
  const FRAME = { width: 1920, height: 1080 };

  it('two waybills in view → the one nearest the centre is read; the neighbour is not, while the first is still in view', () => {
    let recent: SeenCode[] = [];
    const reported: string[] = [];
    const both = [
      hit('EMD-2099-00002', box(150)), hit('990000000002', box(267)), // neighbour, at the left edge
      hit('EMD-2099-00001', box(850)), hit('990000000001', box(967)), // aimed at, in the centre
    ];
    for (let i = 0; i < 6; i++) {
      const r = pickNewCode(both, recent, 1000 + i * 60, FRAME);
      recent = r.recent;
      if (r.report) reported.push(r.report.text);
    }
    expect(reported).toEqual(['EMD-2099-00001']);

    // The phone moves onto the neighbour: the first one leaves the picture, the neighbour is read.
    const r = pickNewCode([hit('EMD-2099-00002', box(850)), hit('990000000002', box(967))], recent, 1400, FRAME);
    expect(r.report?.text).toBe('EMD-2099-00002');
  });
});

describe('M2-06 C3 — aiming on a busy table (phone test feedback)', () => {
  const W = 110;
  const box = (cx: number, cy = 540) => ({ x: cx - W / 2, y: cy - W / 2, width: W, height: W });
  // A waybill = order QR + tracking QR, 1.6 mm (~7 px) apart, centred at cx.
  const waybill = (n: number, cx: number, cy = 540) => [
    { text: `EMD-2099-0000${n}`, format: 'qr_code', box: box(cx - 58, cy) },
    { text: `99000000000${n}`, format: 'qr_code', box: box(cx + 58, cy) },
  ];
  const FRAME = { width: 1920, height: 1080 };
  const orderOf = (t: string) => t.slice(-1);

  it('sweeping across waybills that stay in view together: each one is read as soon as it is under the guide', () => {
    let recent: SeenCode[] = [];
    const reported: string[] = [];
    let t = 1000;
    // The sheet: waybills 1..4 in a row, 300 px apart; the phone moves right, 1 frame per 60 ms.
    for (let aim = 1; aim <= 4; aim++) {
      for (let f = 0; f < 5; f++) {
        const hits = [1, 2, 3, 4].flatMap((n) => waybill(n, 960 + (n - aim) * 300));
        const r = pickNewCode(hits, recent, (t += 60), FRAME);
        recent = r.recent;
        if (r.report) reported.push(orderOf(r.report.text));
      }
    }
    expect(reported).toEqual(['1', '2', '3', '4']);
  });

  it('a lone waybill at the edge of the picture is still read (no fitting into the guide)', () => {
    const r = pickNewCode(waybill(1, 180, 150), [], 1000, FRAME);
    expect(r.report && orderOf(r.report.text)).toBe('1');
  });

  it('the neighbour next to the scanned parcel is never read while the phone stays on the first one', () => {
    let recent: SeenCode[] = [];
    const reported: string[] = [];
    for (let i = 0; i < 20; i++) {
      const r = pickNewCode([...waybill(1, 960), ...waybill(2, 1400)], recent, 1000 + i * 60, FRAME);
      recent = r.recent;
      if (r.report) reported.push(orderOf(r.report.text));
    }
    expect(reported).toEqual(['1']);
  });
});

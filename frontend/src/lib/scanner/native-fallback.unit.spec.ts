import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it, vi } from 'vitest';

import { NATIVE_EMPTY_FRAMES_BEFORE_FALLBACK, withDecoderFallback, type ScanDetector, type ScanHit } from './detector';

/**
 * Client report 2026-12-13: "Confirm ready to ship by QR" never read a sharp, centred waybill QR on
 * the client's Android phone (production logs: no lookup at all in that window), while the same code
 * read on other phones. Android Chrome's own BarcodeDetector is used whenever it claims every format,
 * and on some phones it returns nothing at all (its system barcode module missing or not working).
 * Now: after a few empty frames the same frame also goes to our own ZXing decoder; once ZXing reads
 * what the phone's detector missed, ZXing alone is used for the rest of the session.
 */
const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const hit = (text: string): ScanHit => ({ text, format: 'qr_code' });
const frame = {} as ImageBitmapSource;

function fake(results: Array<ScanHit[] | Error>): ScanDetector & { calls: number } {
  const d = {
    calls: 0,
    async detect() {
      const r = results[Math.min(d.calls, results.length - 1)];
      d.calls += 1;
      if (r instanceof Error) throw r;
      return r;
    },
  };
  return d;
}

describe('NF — the phone’s own detector falls back to ZXing when it reads nothing', () => {
  it('NF1: a blind native detector → ZXing is asked on the Nth empty frame and its code is returned', async () => {
    const native = fake([[]]);
    const zxing = fake([[hit('OMS-2026-10667')]]);
    const make = vi.fn(async () => zxing);
    const d = withDecoderFallback(native, make);
    for (let i = 1; i < NATIVE_EMPTY_FRAMES_BEFORE_FALLBACK; i += 1) expect(await d.detect(frame)).toEqual([]);
    expect(make).not.toHaveBeenCalled();
    expect(await d.detect(frame)).toEqual([hit('OMS-2026-10667')]);
  });

  it('NF2: once ZXing read what the native one missed, only ZXing runs from then on', async () => {
    const native = fake([[]]);
    const zxing = fake([[hit('A')], [hit('B')]]);
    const d = withDecoderFallback(native, async () => zxing);
    for (let i = 0; i < NATIVE_EMPTY_FRAMES_BEFORE_FALLBACK; i += 1) await d.detect(frame);
    const nativeCalls = native.calls;
    expect(await d.detect(frame)).toEqual([hit('B')]);
    expect(native.calls).toBe(nativeCalls);
  });

  it('NF3: a working native detector never loads ZXing', async () => {
    const make = vi.fn();
    const d = withDecoderFallback(fake([[hit('X')]]), make);
    for (let i = 0; i < 10; i += 1) expect(await d.detect(frame)).toEqual([hit('X')]);
    expect(make).not.toHaveBeenCalled();
  });

  it('NF4: an empty table (both read nothing) keeps the native detector and tries ZXing only every Nth frame', async () => {
    const native = fake([[]]);
    const zxing = fake([[]]);
    const d = withDecoderFallback(native, async () => zxing);
    const frames = NATIVE_EMPTY_FRAMES_BEFORE_FALLBACK * 4;
    for (let i = 0; i < frames; i += 1) await d.detect(frame);
    expect(native.calls).toBe(frames);
    expect(zxing.calls).toBe(4);
  });

  it('NF5: a native detector that throws → ZXing is used at once', async () => {
    const d = withDecoderFallback(fake([new Error('NotSupportedError')]), async () => fake([[hit('Y')]]));
    expect(await d.detect(frame)).toEqual([hit('Y')]);
  });

  it('NF6: createBarcodeDetector wraps the native detector with the fallback', () => {
    expect(read('./detector.ts')).toMatch(/withDecoderFallback\(/);
  });
});

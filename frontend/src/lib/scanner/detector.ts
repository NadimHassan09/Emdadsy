import { BarcodeDetector as ZxingBarcodeDetector, prepareZXingModule } from 'barcode-detector/ponyfill';
// Served from our own build: the library would otherwise download it from a public CDN.
import bundledWasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';

import type { ScanFormat } from './formats';
import { canonicalBarcode } from './scan-text';

/**
 * M2-06 decoder: the browser's own BarcodeDetector where it reads every format we need (Android
 * Chrome, fast, on the GPU/ML side), otherwise ZXing-C++ compiled to WebAssembly (iPhone Safari,
 * Firefox, desktops). Both read the whole frame.
 */
/** `box`: where the code is in the frame (when the decoder says), to tell a waybill's two QRs apart. */
export type ScanHit = { text: string; format: string; box?: { x: number; y: number; width: number; height: number } };

export interface ScanDetector {
  detect(source: ImageBitmapSource): Promise<ScanHit[]>;
}

type DetectedBarcode = {
  rawValue: string;
  format: string;
  boundingBox?: { x: number; y: number; width: number; height: number };
};
type DetectorClass = {
  new (opts: { formats: string[] }): { detect(source: ImageBitmapSource): Promise<DetectedBarcode[]> };
  getSupportedFormats(): Promise<string[]>;
};

export function zxingOverrides({ wasmUrl }: { wasmUrl: string }) {
  return {
    locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path),
  };
}

let configured = false;

/** Where the WebAssembly decoder comes from. Tests pass the file's bytes; the app uses its bundle. */
export function configureZxing(opts: { wasmUrl?: string; wasmBinary?: ArrayBuffer } = {}): void {
  const overrides = opts.wasmBinary
    ? { wasmBinary: opts.wasmBinary }
    : zxingOverrides({ wasmUrl: opts.wasmUrl ?? bundledWasmUrl });
  prepareZXingModule({ overrides, fireImmediately: false });
  configured = true;
}

async function nativeDetectorFor(formats: readonly ScanFormat[]): Promise<DetectorClass | null> {
  const Native = (globalThis as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
  if (!Native || (Native as unknown) === ZxingBarcodeDetector) return null;
  try {
    const supported = await Native.getSupportedFormats();
    return formats.every((f) => supported.includes(f)) ? Native : null;
  } catch {
    return null;
  }
}

/** Empty frames from the phone's own detector before the same frame also goes to ZXing. */
export const NATIVE_EMPTY_FRAMES_BEFORE_FALLBACK = 3;

/**
 * Client report 2026-12-13: on some Android phones the browser's own BarcodeDetector claims every
 * format but never reads anything (its system barcode module missing or broken), so a sharp waybill QR
 * was never read. Every Nth empty frame also goes to ZXing; once ZXing reads what the phone's detector
 * missed (or the phone's detector throws), ZXing alone is used from then on. A working native detector
 * never loads ZXing; an empty table costs one ZXing pass every N frames.
 */
export function withDecoderFallback(primary: ScanDetector, makeFallback: () => Promise<ScanDetector>): ScanDetector {
  let fallback: Promise<ScanDetector> | null = null;
  let useFallbackOnly = false;
  let empty = 0;
  const viaFallback = (source: ImageBitmapSource) => {
    fallback ??= makeFallback();
    return fallback.then((d) => d.detect(source));
  };
  return {
    async detect(source) {
      if (useFallbackOnly) return viaFallback(source);
      let hits: ScanHit[];
      try {
        hits = await primary.detect(source);
      } catch {
        useFallbackOnly = true;
        return viaFallback(source);
      }
      if (hits.length > 0) {
        empty = 0;
        return hits;
      }
      empty += 1;
      if (empty % NATIVE_EMPTY_FRAMES_BEFORE_FALLBACK !== 0) return hits;
      const rescued = await viaFallback(source);
      if (rescued.length > 0) useFallbackOnly = true;
      return rescued;
    },
  };
}

export async function createBarcodeDetector(
  formats: readonly ScanFormat[],
  opts: { native?: boolean } = {},
): Promise<ScanDetector> {
  if (!configured) configureZxing();
  const Native = opts.native === false ? null : await nativeDetectorFor(formats);
  if (Native) {
    return withDecoderFallback(wrapDetector(new Native({ formats: [...formats] }), formats), async () =>
      wrapDetector(new (ZxingBarcodeDetector as unknown as DetectorClass)({ formats: [...formats] }), formats),
    );
  }
  return wrapDetector(new (ZxingBarcodeDetector as unknown as DetectorClass)({ formats: [...formats] }), formats);
}

function wrapDetector(
  detector: { detect(source: ImageBitmapSource): Promise<DetectedBarcode[]> },
  formats: readonly ScanFormat[],
): ScanDetector {
  return {
    async detect(source) {
      const found = await detector.detect(source);
      const seen = new Set<string>();
      const hits: ScanHit[] = [];
      for (const b of found) {
        const hit = canonicalBarcode({ format: b.format, text: b.rawValue ?? '' }, formats);
        if (!hit.text || seen.has(hit.text)) continue;
        seen.add(hit.text);
        const bb = b.boundingBox;
        hits.push(bb ? { ...hit, box: { x: bb.x, y: bb.y, width: bb.width, height: bb.height } } : hit);
      }
      return hits;
    },
  };
}

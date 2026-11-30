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

export async function createBarcodeDetector(
  formats: readonly ScanFormat[],
  opts: { native?: boolean } = {},
): Promise<ScanDetector> {
  if (!configured) configureZxing();
  const Cls =
    (opts.native === false ? null : await nativeDetectorFor(formats)) ??
    (ZxingBarcodeDetector as unknown as DetectorClass);
  const detector = new Cls({ formats: [...formats] });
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

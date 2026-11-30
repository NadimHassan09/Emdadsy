/**
 * Test-only helpers for M2-06: build camera-like frames of printed codes, so the decoder is tested
 * on pictures instead of on a real camera. Not imported by the app.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

import QRCode from 'qrcode';

/** Node has no ImageData or DOMRectReadOnly; the decoder only needs these simple shapes. */
export function installImageData(): void {
  const g = globalThis as { ImageData?: unknown; DOMRectReadOnly?: unknown };
  g.DOMRectReadOnly ??= class {
    x: number;
    y: number;
    width: number;
    height: number;
    constructor(x = 0, y = 0, width = 0, height = 0) {
      this.x = x;
      this.y = y;
      this.width = width;
      this.height = height;
    }
    get top() {
      return Math.min(this.y, this.y + this.height);
    }
    get left() {
      return Math.min(this.x, this.x + this.width);
    }
    get right() {
      return Math.max(this.x, this.x + this.width);
    }
    get bottom() {
      return Math.max(this.y, this.y + this.height);
    }
    static fromRect(r: { x?: number; y?: number; width?: number; height?: number } = {}) {
      return new this(r.x, r.y, r.width, r.height);
    }
  };
  if (g.ImageData) return;
  g.ImageData = class {
    data: Uint8ClampedArray;
    width: number;
    height: number;
    colorSpace = 'srgb';
    constructor(data: Uint8ClampedArray, width: number, height: number) {
      this.data = data;
      this.width = width;
      this.height = height;
    }
  };
}

/** A .wasm file read from node_modules: tests never download it. */
export function localZxingWasm(which: 'reader' | 'writer' = 'reader'): ArrayBuffer {
  const require = createRequire(import.meta.url);
  const buf = readFileSync(require.resolve(`zxing-wasm/${which}/zxing_${which}.wasm`));
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

let writerReady = false;

/** Any request to a CDN fails the test that made it. */
export function blockCdnFetch(): string[] {
  const blocked: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (/^https?:/i.test(url)) {
      blocked.push(url);
      throw new Error(`Blocked network request in test: ${url}`);
    }
    return real(input, init);
  }) as typeof fetch;
  return blocked;
}

type SceneOptions = {
  /** Frame size of the camera stream. */
  width?: number;
  height?: number;
  /** Lens/focus blur in pixels of a 1920-wide frame. */
  blur?: number;
  rotationDeg?: number;
  paper?: number;
  ink?: number;
  noise?: number;
  /** Printed size of the QR (the waybill prints 24 mm). */
  qrMm?: number;
  /** Horizontal field of view of a typical phone main camera. */
  fovDeg?: number;
  /** Extra codes printed next to the first, in mm to the right. */
  neighbours?: Array<{ text: string; offsetMm: number }>;
};

/**
 * A waybill QR seen by a phone `distanceCm` away: printed with no quiet zone (as today), other label
 * print around it, blur, sensor noise and rotation. Rendered at 1920 px wide, then averaged down to
 * the stream size, the way a camera bins its sensor.
 */
export function waybillFrame(text: string, distanceCm: number, opts: SceneOptions = {}): ImageData {
  installImageData();
  const {
    width = 1920,
    height = 1080,
    blur = 1.5,
    rotationDeg = 0,
    paper = 235,
    ink = 25,
    noise = 10,
    qrMm = 24,
    fovDeg = 65,
    neighbours = [],
  } = opts;
  const W = 1920;
  const H = Math.round((W * height) / width);
  const viewMm = 2 * distanceCm * 10 * Math.tan(((fovDeg / 2) * Math.PI) / 180);
  const pxPerMm = W / viewMm;
  const g = new Float32Array(W * H).fill(paper);

  const codes = [{ text, offsetMm: 0 }, ...neighbours].map((c) => {
    const m = QRCode.create(c.text, { errorCorrectionLevel: 'M' }).modules;
    return { m, mod: (qrMm * pxPerMm) / m.size, cx: W / 2 + c.offsetMm * pxPerMm, cy: H / 2 };
  });
  const a = (rotationDeg * Math.PI) / 180;
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let painted = false;
      let nearCode = false;
      for (const c of codes) {
        const dx = x - c.cx;
        const dy = y - c.cy;
        const u = (ca * dx + sa * dy) / c.mod + c.m.size / 2;
        const v = (-sa * dx + ca * dy) / c.mod + c.m.size / 2;
        if (u >= 0 && v >= 0 && u < c.m.size && v < c.m.size) {
          nearCode = true;
          if (c.m.data[Math.floor(v) * c.m.size + Math.floor(u)]) painted = true;
        } else if (u > -1 && v > -1 && u < c.m.size + 1 && v < c.m.size + 1) {
          nearCode = true;
        }
      }
      if (painted) g[y * W + x] = ink;
      else if (!nearCode && (Math.floor(x / 9) + Math.floor(y / 13)) % 5 === 0) g[y * W + x] = 60;
    }
  }
  boxBlur(g, W, H, Math.max(1, Math.round(blur)));
  return downsample(g, W, H, width, height, noise);
}

function boxBlur(g: Float32Array, W: number, H: number, r: number): void {
  for (let pass = 0; pass < 2; pass++) {
    const t = new Float32Array(g);
    for (let y = 0; y < H; y++)
      for (let x = r; x < W - r; x++) {
        let s = 0;
        for (let k = -r; k <= r; k++) s += t[y * W + x + k];
        g[y * W + x] = s / (2 * r + 1);
      }
    const t2 = new Float32Array(g);
    for (let y = r; y < H - r; y++)
      for (let x = 0; x < W; x++) {
        let s = 0;
        for (let k = -r; k <= r; k++) s += t2[(y + k) * W + x];
        g[y * W + x] = s / (2 * r + 1);
      }
  }
}

function downsample(g: Float32Array, W: number, H: number, outW: number, outH: number, noise: number): ImageData {
  const sx = W / outW;
  const sy = H / outH;
  const d = new Uint8ClampedArray(outW * outH * 4);
  let seed = 7;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff - 0.5;
  };
  for (let y = 0; y < outH; y++)
    for (let x = 0; x < outW; x++) {
      let t = 0;
      let n = 0;
      for (let yy = Math.floor(y * sy); yy < Math.max(Math.floor((y + 1) * sy), Math.floor(y * sy) + 1); yy++)
        for (let xx = Math.floor(x * sx); xx < Math.max(Math.floor((x + 1) * sx), Math.floor(x * sx) + 1); xx++) {
          t += g[yy * W + xx];
          n++;
        }
      const v = t / n + rnd() * noise * 2;
      const i = (y * outW + x) * 4;
      d[i] = d[i + 1] = d[i + 2] = v;
      d[i + 3] = 255;
    }
  return new ImageData(d, outW, outH);
}

/** A printed code of any format, scaled and with a white margin, as a clean photo would show it. */
export async function printedCode(
  text: string,
  format: 'QRCode' | 'Code128' | 'Code39' | 'EAN13' | 'EAN8' | 'UPCA' | 'UPCE' | 'ITF',
  scale = 3,
  margin = 24,
): Promise<ImageData> {
  installImageData();
  const { writeBarcode, prepareZXingModule } = await import('zxing-wasm/writer');
  if (!writerReady) {
    prepareZXingModule({ overrides: { wasmBinary: localZxingWasm('writer') }, fireImmediately: false });
    writerReady = true;
  }
  const out = await writeBarcode(text, { format });
  if (out.error || !out.symbol) throw new Error(`Cannot write ${format} "${text}": ${out.error}`);
  const sym = out.symbol;
  const W = sym.width * scale + margin * 2;
  const H = sym.height * scale + margin * 2;
  const d = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let y = 0; y < H - margin * 2; y++)
    for (let x = 0; x < W - margin * 2; x++) {
      const v = sym.data[Math.floor(y / scale) * sym.width + Math.floor(x / scale)];
      const i = ((y + margin) * W + x + margin) * 4;
      d[i] = d[i + 1] = d[i + 2] = v;
    }
  return new ImageData(d, W, H);
}

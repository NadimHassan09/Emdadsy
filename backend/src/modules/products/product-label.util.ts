import { esc, fontFace } from '../oms/oms-instruction-sheet';

/** Text encoded in the QR of a product label. Stable: scanning it finds the product (and lot). */
export const PRODUCT_LABEL_QR_PREFIX = 'EMDADP:';

const UUID_RE = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const CODE_RE = new RegExp(`^${PRODUCT_LABEL_QR_PREFIX}(${UUID_RE})(?::(${UUID_RE}))?$`, 'i');
const BARE_UUID_RE = new RegExp(`^${UUID_RE}$`);

export function productLabelQrText(productId: string, lotId?: string | null): string {
  return lotId ? `${PRODUCT_LABEL_QR_PREFIX}${productId}:${lotId}` : `${PRODUCT_LABEL_QR_PREFIX}${productId}`;
}

/** `EMDADP:<productId>[:<lotId>]` or a bare full UUID (a product id) -> ids; anything else -> null. */
export function parseProductLabelCode(
  text: string | null | undefined,
): { productId: string; lotId: string | null; viaPrefix: boolean } | null {
  const t = (text ?? '').trim();
  if (!t) return null;
  const m = CODE_RE.exec(t);
  if (m) return { productId: m[1].toLowerCase(), lotId: m[2] ? m[2].toLowerCase() : null, viaPrefix: true };
  if (BARE_UUID_RE.test(t)) return { productId: t.toLowerCase(), lotId: null, viaPrefix: false };
  return null;
}

export type RotationMethod = 'FIFO' | 'FEFO';

/** FEFO (first expired, first out) when the product tracks expiry or the lot has an expiry date; else FIFO. */
export function rotationMethodFor(
  expiryTracking: boolean | null | undefined,
  lotExpiryDate?: Date | string | null,
): RotationMethod {
  return expiryTracking || lotExpiryDate ? 'FEFO' : 'FIFO';
}

export type ProductLabelData = {
  productId: string;
  name: string;
  sku: string;
  qrText: string;
  weightKg: string | null;
  dimensionsCm: string | null;
  volumeCbm: string | null;
  rotation: RotationMethod;
  lot: { lotNumber: string; expiryDate: string | null } | null;
  /** Shown lines; `total` is the number of distinct locations holding stock. */
  locations: { shown: string[]; total: number };
};

const num = (v: unknown): number | null => {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const trimNum = (n: number, digits: number): string => String(Number(n.toFixed(digits)));

export const MAX_LABEL_LOCATIONS = 3;

export function buildProductLabelData(input: {
  product: {
    id: string;
    name: string;
    sku: string;
    weightKg?: unknown;
    lengthCm?: unknown;
    widthCm?: unknown;
    heightCm?: unknown;
    volumeCbm?: unknown;
    expiryTracking?: boolean | null;
  };
  lot?: { id: string; lotNumber: string; expiryDate?: Date | string | null } | null;
  locationNames?: string[];
}): ProductLabelData {
  const { product, lot } = input;
  const w = num(product.weightKg);
  const l = num(product.lengthCm);
  const wd = num(product.widthCm);
  const h = num(product.heightCm);
  const v = num(product.volumeCbm);
  const names = [...new Set((input.locationNames ?? []).map((n) => n.trim()).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, 'en', { numeric: true }),
  );
  const expiry = lot?.expiryDate ? new Date(lot.expiryDate).toISOString().slice(0, 10) : null;
  return {
    productId: product.id,
    name: product.name,
    sku: product.sku,
    qrText: productLabelQrText(product.id, lot?.id),
    weightKg: w != null ? trimNum(w, 4) : null,
    dimensionsCm:
      l != null && wd != null && h != null ? `${trimNum(l, 2)} × ${trimNum(wd, 2)} × ${trimNum(h, 2)}` : null,
    volumeCbm: v != null ? trimNum(v, 6) : null,
    rotation: rotationMethodFor(product.expiryTracking, lot?.expiryDate),
    lot: lot ? { lotNumber: lot.lotNumber, expiryDate: expiry } : null,
    locations: { shown: names.slice(0, MAX_LABEL_LOCATIONS), total: names.length },
  };
}

const h = (v: unknown): string => esc(String(v ?? ''));

/** Same page as the OMS waybill (10 × 15 cm) so the same label printer works. */
export function renderProductLabelHtml(data: ProductLabelData, qrDataUri: string, logoDataUri = ''): string {
  const row = (ar: string, en: string, value: string | null) =>
    `<div class="row"><span class="k">${h(ar)} <i>${h(en)}</i></span><span class="v" dir="auto">${
      value ? h(value) : '—'
    }</span></div>`;
  const loc =
    data.locations.total === 0
      ? '—'
      : data.locations.total === 1
        ? data.locations.shown[0]
        : `Multiple (${data.locations.total}): ${data.locations.shown.join(', ')}${
            data.locations.total > data.locations.shown.length ? ' …' : ''
          }`;
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${h(data.sku)}</title>
<style>
${fontFace}
@page { size: 100mm 150mm; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { width: 100mm; height: 150mm; font-family: Cairo, Tahoma, sans-serif; color: #0f172a; font-size: 11px;
  -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.label { width: 100mm; height: 150mm; padding: 5mm; display: flex; flex-direction: column; gap: 2.5mm; overflow: hidden; }
.top { display: flex; align-items: center; justify-content: space-between; border-bottom: 0.5mm solid #14532d; padding-bottom: 2mm; }
.top img { height: 9mm; width: auto; }
.rot { font-weight: 800; font-size: 14px; color: #fff; background: #14532d; padding: 0.5mm 3mm; border-radius: 1.5mm; direction: ltr; }
.name { font-size: 17px; font-weight: 800; line-height: 1.25; max-height: 22mm; overflow: hidden; unicode-bidi: plaintext;
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow-wrap: anywhere; }
.sku { font-size: 15px; font-weight: 700; direction: ltr; text-align: right; font-family: Consolas, monospace; overflow-wrap: anywhere; }
.qr { display: flex; justify-content: center; }
.qr img { width: 42mm; height: 42mm; }
.pid { font-size: 7.5px; color: #475569; direction: ltr; text-align: center; font-family: Consolas, monospace; }
.rows { display: flex; flex-direction: column; gap: 1mm; margin-top: 1mm; }
.row { display: flex; justify-content: space-between; gap: 3mm; border-bottom: 0.2mm solid #e2e8f0; padding-bottom: 0.8mm; }
.k { color: #475569; white-space: nowrap; } .k i { font-style: normal; font-size: 8.5px; color: #94a3b8; }
.v { font-weight: 700; text-align: left; direction: ltr; overflow-wrap: anywhere; max-width: 60mm; }
</style></head>
<body><div class="label">
  <div class="top">${logoDataUri ? `<img src="${logoDataUri}" alt="">` : '<span></span>'}
    <span class="rot">${h(data.rotation)}</span></div>
  <div class="name">${h(data.name)}</div>
  <div class="sku">${h(data.sku)}</div>
  <div class="qr"><img src="${qrDataUri}" alt="QR"></div>
  <div class="pid">${h(data.productId)}</div>
  <div class="rows">
    ${row('الوزن', 'Weight', data.weightKg ? `${data.weightKg} kg` : null)}
    ${row('الأبعاد', 'L×W×H', data.dimensionsCm ? `${data.dimensionsCm} cm` : null)}
    ${row('الحجم', 'Volume', data.volumeCbm ? `${data.volumeCbm} CBM` : null)}
    ${row('طريقة التدوير', 'Rotation', data.rotation === 'FEFO' ? 'FEFO' : 'FIFO')}
    ${data.lot ? row('رقم الدفعة', 'Lot', data.lot.lotNumber) : ''}
    ${data.lot ? row('تاريخ الانتهاء', 'Expiry', data.lot.expiryDate) : ''}
    ${row('الموقع', 'Location', loc)}
  </div>
</div></body></html>`;
}

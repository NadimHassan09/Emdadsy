import { normalizeWaybillScan } from '../oms-waybill-scan';
import type { ScanFormat } from './formats';

/**
 * The code a person meant: trimmed, and the last path part when a QR holds a tracking URL
 * (`https://…/track/EMD-123` → `EMD-123`). Same rule the waybill status scan already uses.
 */
export function cleanScanText(raw: string): string {
  return normalizeWaybillScan(raw ?? '');
}

/**
 * One text for one printed code on every device. ZXing reports a UPC-A as a 13-digit EAN with a
 * leading 0, while Android's built-in detector reports the 12 digits; a 12-digit AWB must stay 12.
 */
export function canonicalBarcode(
  hit: { format: string; text: string },
  requested: readonly ScanFormat[],
): { format: string; text: string } {
  const text = hit.text.trim();
  if (hit.format === 'ean_13' && requested.includes('upc_a') && /^0\d{12}$/.test(text)) {
    return { format: 'upc_a', text: text.slice(1) };
  }
  // ZXing expands UPC-E to its 13-digit form; the label (and Android's detector) shows 8 digits.
  if (hit.format === 'upc_e' && /^0?\d{12}$/.test(text)) {
    const short = upcAToUpcE(text.length === 13 ? text.slice(1) : text);
    if (short) return { format: 'upc_e', text: short };
  }
  return { format: hit.format, text };
}

/** Standard UPC-A → UPC-E zero suppression; null when the UPC-A has no UPC-E form. */
export function upcAToUpcE(upcA: string): string | null {
  if (!/^[01]\d{11}$/.test(upcA)) return null;
  const n = upcA[0];
  const m = upcA.slice(1, 6);
  const p = upcA.slice(6, 11);
  const c = upcA[11];
  let body: string | null = null;
  if (['000', '100', '200'].includes(m.slice(2)) && p.startsWith('00')) body = m.slice(0, 2) + p.slice(2) + m[2];
  else if (m.slice(3) === '00' && p.startsWith('000')) body = m.slice(0, 3) + p.slice(3) + '3';
  else if (m[4] === '0' && p.startsWith('0000')) body = m.slice(0, 4) + p[4] + '4';
  else if (p.startsWith('0000') && p[4] >= '5') body = m + p[4];
  return body ? n + body + c : null;
}

import type { ScanHit } from './detector';
import { scanKey } from './scan-list';
import { cleanScanText } from './scan-text';

/**
 * M2-06: which code in a camera frame is a new scan.
 * - A code still in view (seen within HOLD_MS) is the scan already made, not a new one.
 * - A code right beside it, of the same size, is the other QR of the same waybill (order number +
 *   carrier tracking number, 1.6 mm apart), so it is not a second scan either.
 * - Several waybills in view: only the one nearest the centre of the picture (the one aimed at) is
 *   read, so a parcel lying next to it is not scanned by mistake.
 */
export const HOLD_MS = 700;

export type ScanBox = { x: number; y: number; width: number; height: number };
export type SeenCode = { key: string; at: number; box?: ScanBox };

/** Same size, and the gap between the two is under half a code's width. */
export function besideEachOther(a?: ScanBox, b?: ScanBox): boolean {
  if (!a || !b) return false;
  const small = Math.min(a.width, b.width, a.height, b.height);
  const big = Math.max(a.width, b.width, a.height, b.height);
  if (small <= 0 || big / small > 1.6) return false;
  const dx = Math.max(0, Math.max(a.x, b.x) - Math.min(a.x + a.width, b.x + b.width));
  const dy = Math.max(0, Math.max(a.y, b.y) - Math.min(a.y + a.height, b.y + b.height));
  return Math.max(dx, dy) <= small * 0.5;
}

export function pickNewCode(
  hits: ScanHit[],
  recent: SeenCode[],
  now: number,
  frame?: { width: number; height: number },
): { report: ScanHit | null; recent: SeenCode[] } {
  const live = new Map(recent.filter((s) => now - s.at < HOLD_MS).map((s) => [s.key, s] as const));
  const keyed = hits.map((h) => ({ hit: h, key: scanKey(cleanScanText(h.text)) })).filter((k) => k.key);

  // Codes already scanned and still in view, then the codes beside them (same waybill).
  const known = new Set(keyed.filter((k) => live.has(k.key)).map((k) => k.key));
  let grew = true;
  while (grew) {
    grew = false;
    for (const k of keyed) {
      if (known.has(k.key)) continue;
      const anchor = keyed.find((o) => known.has(o.key) && besideEachOther(o.hit.box, k.hit.box));
      if (anchor) {
        known.add(k.key);
        grew = true;
      }
    }
  }

  // Several codes in view (a busy table, parcels side by side): only the code nearest the centre of
  // the picture, under the guide, is the one aimed at. It is read as soon as the phone points at it,
  // even with other waybills still in the picture; a parcel next to it is never read by mistake.
  // A lone waybill anywhere in the picture is still read (no fitting it into the guide).
  let fresh: (typeof keyed)[number] | null = null;
  const withBox = frame ? keyed.filter((k) => k.hit.box) : [];
  if (frame && withBox.length > 0) {
    const cx = frame.width / 2;
    const cy = frame.height / 2;
    const dist = (b: ScanBox) => Math.hypot(b.x + b.width / 2 - cx, b.y + b.height / 2 - cy);
    const aimed = withBox.reduce((a, b) => (dist(b.hit.box!) < dist(a.hit.box!) ? b : a));
    fresh = known.has(aimed.key) ? null : aimed;
  } else {
    fresh = keyed.find((k) => !known.has(k.key)) ?? null; // decoder gave no positions
  }
  if (fresh) {
    known.add(fresh.key);
    for (const k of keyed) if (besideEachOther(fresh.hit.box, k.hit.box)) known.add(k.key);
  }

  for (const k of keyed) if (known.has(k.key)) live.set(k.key, { key: k.key, at: now, box: k.hit.box });
  return { report: fresh?.hit ?? null, recent: [...live.values()] };
}

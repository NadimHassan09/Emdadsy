import { tr } from './ui-text';
/**
 * Milestone 15 (FIN-0151, D-060): resource volume is shown for information only. It is never priced
 * or added to an invoice; products without dimensions count 0 m³ and are flagged, never guessed.
 */
export const VOLUME_INFORMATIONAL_NOTE =
  'Volume is shown for information only and is never charged. Used storage = on-hand stock × product volume.';

/** Flag text for products in stock without dimensions; empty when there are none. */
export function missingDimensionsText(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '';
  return count === 1
    ? tr('1 product in stock has no dimensions and counts as 0 m³. Add its length, width and height.', 'منتج واحد في المخزون بلا أبعاد ويُحتسب 0 م³. أضف الطول والعرض والارتفاع.')
    : tr(`${count} products in stock have no dimensions and count as 0 m³. Add their length, width and height.`, `${count} منتجات في المخزون بلا أبعاد وتُحتسب 0 م³. أضف الطول والعرض والارتفاع.`);
}

/**
 * Milestone 15 (FIN-0151): the client sees storage consumption from stock; products without dimensions
 * are not counted and are named, never guessed. Volume is informational and never charged.
 */
export function clientMissingDimensionsText(count: number, arabic: boolean): string {
  if (!Number.isFinite(count) || count <= 0) return '';
  if (arabic) {
    return count === 1
      ? 'منتج واحد في المخزون بلا أبعاد، لذلك لا يُحسب حجمه.'
      : `${count} منتجات في المخزون بلا أبعاد، لذلك لا يُحسب حجمها.`;
  }
  return count === 1
    ? '1 product in stock has no dimensions, so its volume is not counted.'
    : `${count} products in stock have no dimensions, so their volume is not counted.`;
}

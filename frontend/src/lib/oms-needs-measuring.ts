/**
 * Owner 2026-12-13: an order with products that have no weight or dimensions is accepted and waits at
 * approval until the warehouse measures them. The server sends the SKUs in `needsMeasuring`.
 */
export function needsMeasuringText(skus: string[] | null | undefined, isArabic: boolean): string | null {
  if (!skus?.length) return null;
  const list = skus.join(isArabic ? '، ' : ', ');
  return isArabic
    ? `بانتظار قياس المنتجات: ${list}. يُدخل المستودع الوزن والأبعاد على المنتج، ثم يمكن اعتماد الطلب.`
    : `Waiting for measurements: ${list}. The warehouse enters the weight and dimensions on the product, then the order can be approved.`;
}

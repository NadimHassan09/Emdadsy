import type { ReactElement } from 'react';

import type { OmsStockPreview, OmsStockInstruction } from '../../api/oms';
import { isArabicUi } from '../../lib/ui-text';

/**
 * Owner 2026-12-11 (option A): after picking, a product change moves the reserved stock. The staff see
 * exactly where to take the extra units from and where to put the removed units back (location + lot).
 */
export function OmsStockMoves({
  instructions,
  shortages = [],
  saved = false,
  isArabic = isArabicUi(),
}: {
  instructions: OmsStockInstruction[];
  shortages?: OmsStockPreview['shortages'];
  saved?: boolean;
  isArabic?: boolean;
}): ReactElement | null {
  if (!instructions.length && !shortages.length) return null;
  const takes = instructions.filter((i) => i.action === 'take');
  const backs = instructions.filter((i) => i.action === 'put_back');
  const where = (i: OmsStockInstruction) =>
    [
      `${isArabic ? 'الموقع' : 'location'} ${i.location || '—'}`,
      i.lot ? `${isArabic ? 'الدفعة' : 'lot'} ${i.lot}` : null,
      i.expiry ? `${isArabic ? 'انتهاء' : 'exp.'} ${i.expiry}` : null,
    ]
      .filter(Boolean)
      .join(' · ');
  const item = (i: OmsStockInstruction, k: number) => (
    <li key={k} data-testid={`stock-move-${i.action}`}>
      <span className="font-semibold tabular-nums">{Number(i.quantity)} ×</span>{' '}
      <span className="font-medium">{i.sku}</span> {i.productName ? `— ${i.productName}` : ''}{' '}
      <span className="text-text-muted">({where(i)})</span>
    </li>
  );
  return (
    <div
      role="status"
      data-testid="oms-stock-moves"
      className="space-y-2 rounded-lg border border-sky-500/30 bg-status-info-bg px-3 py-2 text-sm text-status-info-fg"
    >
      <p className="font-medium">
        {saved
          ? isArabic
            ? 'تم الحفظ. حركات المخزون المطلوبة الآن:'
            : 'Saved. Stock moves to do now:'
          : isArabic
            ? 'هذا الطلب تم تجهيزه (picked). عند الحفظ يتم تحديث المخزون تلقائياً، وعليك:'
            : 'This order is already picked. On save the stock records update automatically; you then need to:'}
      </p>
      {takes.length ? (
        <div>
          <p className="text-xs font-semibold uppercase">{isArabic ? 'خذ من' : 'Take from'}</p>
          <ul className="ms-4 list-disc">{takes.map(item)}</ul>
        </div>
      ) : null}
      {backs.length ? (
        <div>
          <p className="text-xs font-semibold uppercase">{isArabic ? 'أعد إلى' : 'Put back to'}</p>
          <ul className="ms-4 list-disc">{backs.map(item)}</ul>
        </div>
      ) : null}
      {shortages.length ? (
        <div role="alert" data-testid="stock-move-shortage" className="text-status-danger-fg">
          <p className="font-medium">{isArabic ? 'لا يوجد مخزون كافٍ:' : 'Not enough stock:'}</p>
          <ul className="ms-4 list-disc">
            {shortages.map((s) => (
              <li key={s.productId}>
                {s.sku} {s.name ? `— ${s.name}` : ''}:{' '}
                {isArabic ? `ينقص ${Number(s.missing)} (المتاح ${Number(s.available)})` : `${Number(s.missing)} missing (free ${Number(s.available)})`}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

import type { ReactElement } from 'react';
import { isArabicUi } from '../../lib/ui-text';

/**
 * M1-07 (D-131): the notices of the admin order form. The reasons come from the API (`editRules`), so the
 * words are the server's; only the frame is here. English and Arabic like the rest of the form.
 */

/** Products and quantities are locked: say why (the server's reason), never a silent disabled field. */
export function LinesLockedNotice({ reason, isArabic = isArabicUi() }: { reason: string | null; isArabic?: boolean }): ReactElement {
  return (
    <div
      role="status"
      data-testid="lines-locked-reason"
      className="rounded-lg border border-border-subtle bg-surface-sunken px-3 py-2 text-sm text-text-body"
    >
      <p className="font-medium text-text-strong">
        {isArabic ? 'المنتجات والكميات مقفلة' : 'Products and quantities are locked'}
      </p>
      <p className="mt-1 text-xs">{reason ?? (isArabic ? 'لا يمكن تعديل المنتجات الآن.' : 'They can no longer be changed.')}</p>
    </div>
  );
}

/** D-131.2: the COD amount was typed by hand, so a product change keeps it. Shown before and after saving. */
export function CodKeptNotice({ isArabic = isArabicUi() }: { isArabic?: boolean }): ReactElement {
  return (
    <div
      role="alert"
      data-testid="cod-kept-warning"
      className="rounded-lg border border-status-warning-border bg-status-warning-bg px-3 py-2 text-sm text-status-warning-fg"
    >
      <p className="font-medium">
        {isArabic
          ? 'مبلغ التحصيل (COD) أُدخل يدوياً: لن يتغير عند تعديل المنتجات.'
          : 'The COD amount was typed by hand: it is kept when the products change.'}
      </p>
      <p className="mt-1 text-xs">
        {isArabic
          ? 'راجع المبلغ. لإعادة الحساب من المنتجات، أعد إدخال المبلغ ليساوي إجمالي المنتجات.'
          : 'Check the amount. To follow the products again, type the products total.'}
      </p>
    </div>
  );
}

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { OmsApi } from '../../api/oms';
import { isArabicUi } from '../../lib/ui-text';

/**
 * Milestone 7 (FIN-0188, D-093): cancelled orders whose carrier shipment is still live and not yet
 * handled. Each links to its order, where staff cancel at the carrier or get the goods back and mark it
 * handled.
 */
export function OmsCancelledLiveShipmentsBanner({ isArabic = isArabicUi() }: { isArabic?: boolean }) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: ['oms-cancelled-live-shipments'], queryFn: () => OmsApi.cancelledLiveShipments(), staleTime: 30_000 });
  const rows = q.data ?? [];
  if (!rows.length) return null;
  return (
    <div role="alert" className="mb-3 rounded border border-status-warning-border bg-status-warning-bg p-3 text-sm text-status-warning-fg" data-testid="cancelled-live-shipments">
      <button type="button" className="font-medium underline" onClick={() => setOpen((v) => !v)} data-testid="cancelled-live-shipments-toggle">
        {t(
          `${rows.length} cancelled order(s) still have a live carrier shipment.`,
          `${rows.length} طلب ملغى ما زالت شحنته قائمة لدى شركة الشحن.`,
        )}
      </button>
      {open ? (
        <ul className="mt-2 list-disc ps-5">
          {rows.map((r) => (
            <li key={r.orderId}>
              <Link className="underline" to={`/orders/oms/${r.orderId}`}>
                {r.orderNumber}
              </Link>{' '}
              · {r.shipment?.providerCode ?? ''} {r.shipment?.awb ?? ''} · {r.reason ?? t('Reason not recorded', 'السبب غير مسجّل')}
              {r.carrierCostUsd !== undefined ? (
                <span data-testid="cancelled-live-shipment-cost">
                  {' · '}
                  {r.carrierCostUsd === null
                    ? t('Carrier cost unknown: needs review', 'تكلفة شركة الشحن غير معروفة: تحتاج مراجعة')
                    : t(
                        `Carrier cost ${r.carrierCostUsd} USD on a cancelled order, needs review`,
                        `تكلفة شحن ${r.carrierCostUsd} دولار على طلب ملغى، تحتاج مراجعة`,
                      )}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

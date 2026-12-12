import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { LocationsApi } from '../../api/locations';
import { OmsApi, type OmsOrderCancellation } from '../../api/oms';
import { QK } from '../../constants/query-keys';
import { Button } from '../Button';
import { useToast } from '../ToastProvider';
import { CANCEL_REASON_MIN } from './CancelOrderModal';
import { isArabicUi } from '../../lib/ui-text';

const ACTOR: Record<string, [string, string]> = {
  staff: ['Warehouse team', 'فريق المستودع'],
  client: ['Client', 'العميل'],
  system: ['System (outbound cancelled)', 'النظام (أُلغي أمر الصرف)'],
};

function canManage(role: string | undefined) {
  return role === 'super_admin' || role === 'wh_manager';
}

/**
 * Milestone 7 (FIN-0183, FIN-0188, FIN-0193, FIN-0196): the cancellation of a cancelled order: the
 * reason (or "Reason not recorded" for older cancels), who cancelled, what happened to the stock and
 * the COD, "Goods are back" for stock that waits, and the live carrier shipment to handle.
 */
export function OmsCancellationPanel({
  orderId,
  fallbackReason,
  role,
  carrierCostUsd,
  isArabic = isArabicUi(),
}: {
  orderId: string;
  fallbackReason?: string | null;
  role?: string;
  /** FIN-0186: the shipment's carrier cost in USD (null = unknown); undefined = not shown to this user. */
  carrierCostUsd?: string | null;
  isArabic?: boolean;
}) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['oms-cancellations', orderId], queryFn: () => OmsApi.cancellations(orderId) });
  const rec: OmsOrderCancellation | undefined = q.data?.find((r) => !r.revertedAt);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['oms-cancellations', orderId] });
    void qc.invalidateQueries({ queryKey: [...QK.omsOrders, orderId] });
  };

  const reason = rec?.reason ?? fallbackReason ?? null;
  return (
    <div className="space-y-2 rounded border border-slate-200 p-3 text-sm" data-testid="cancellation-panel">
      {/* Never claim "not recorded" while the record is still loading. */}
      {reason !== null || !q.isPending ? (
        <p>
          <span className="font-medium">{t('Cancellation reason', 'سبب الإلغاء')}: </span>
          <span data-testid="cancellation-reason">{reason ?? t('Reason not recorded', 'السبب غير مسجّل')}</span>
        </p>
      ) : null}
      {rec ? (
        <>
          <p data-testid="cancellation-actor">
            <span className="font-medium">{t('Cancelled by', 'أُلغي بواسطة')}: </span>
            {t(...(ACTOR[rec.actorKind] ?? [rec.actorKind, rec.actorKind]))}
          </p>
          <StockLine rec={rec} t={t} />
          {rec.codInvalidated ? (
            <p>{t(`The COD was invalidated (it was ${rec.codStatusBefore}).`, `أُبطل التحصيل (كان ${rec.codStatusBefore}).`)}</p>
          ) : null}
          {rec.carrierCancelRequested ? (
            <p data-testid="cancellation-carrier-result">
              {t('Carrier cancel request', 'طلب الإلغاء لدى شركة الشحن')}: {rec.carrierCancelResult?.outcome ?? '—'}
              {rec.carrierCancelResult?.message ? ` (${rec.carrierCancelResult.message})` : ''}
            </p>
          ) : null}
          {rec.stockState === 'awaiting_return' && canManage(role) ? (
            <GoodsAreBack orderId={orderId} rec={rec} onDone={refresh} t={t} toast={toast} />
          ) : null}
          {rec.liveShipment && !rec.shipmentReviewedAt ? (
            <LiveShipment orderId={orderId} rec={rec} canAct={canManage(role)} onDone={refresh} t={t} toast={toast} carrierCostUsd={carrierCostUsd} />
          ) : null}
          {rec.shipmentReviewedAt ? (
            <p className="text-text-muted">
              {t('Carrier shipment handled', 'تمت معالجة الشحنة')}: {rec.shipmentReviewNote}
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

type T = (en: string, ar: string) => string;

function StockLine({ rec, t }: { rec: OmsOrderCancellation; t: T }) {
  if (rec.stockState === 'none') return <p data-testid="cancellation-stock">{t('No stock had left the shelf.', 'لم يخرج أي مخزون من الرف.')}</p>;
  if (rec.stockState === 'restored') {
    return <p data-testid="cancellation-stock">{t('The stock was put back.', 'أُعيد المخزون.')}</p>;
  }
  return (
    <p data-testid="cancellation-stock" className="text-status-warning-fg">
      {rec.deliveredBefore
        ? t('The goods are with the customer. Stock goes back when they come back.', 'البضاعة لدى الزبون. يعود المخزون عند عودتها.')
        : t('Waiting for the goods to come back before the stock is put back.', 'بانتظار عودة البضاعة قبل إعادة المخزون.')}
    </p>
  );
}

function GoodsAreBack({
  orderId,
  rec,
  onDone,
  t,
  toast,
}: {
  orderId: string;
  rec: OmsOrderCancellation;
  onDone: () => void;
  t: T;
  toast: ReturnType<typeof useToast>;
}) {
  const [open, setOpen] = useState(false);
  const [sure, setSure] = useState(false);
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const rows = rec.stockMovements ?? [];
  const locs = rec.locations ?? {};
  const warehouseId = Object.values(locs)[0]?.warehouseId;
  const options = useQuery({
    queryKey: ['m7-restore-locations', warehouseId],
    queryFn: () => LocationsApi.lookup({ warehouseId: warehouseId!, limit: 100, status: 'active' }),
    enabled: open && !!warehouseId,
  });
  const missing = rows.filter((r) => locs[r.locationId] && !locs[r.locationId].usable && !chosen[r.locationId]);
  const mut = useMutation({
    mutationFn: () => OmsApi.restoreCancelledStock(orderId, Object.keys(chosen).length ? chosen : undefined),
    onSuccess: () => {
      toast.success(t('The stock was put back.', 'أُعيد المخزون.'));
      setOpen(false);
      onDone();
    },
    onError: (e: Error) => {
      toast.error(e.message);
      setSure(false);
    },
  });

  if (!open) {
    return (
      <Button type="button" variant="secondary" onClick={() => { setOpen(true); setSure(false); }} data-testid="goods-are-back">
        {t('Goods are back', 'عادت البضاعة')}
      </Button>
    );
  }
  return (
    <div className="space-y-2 rounded border border-slate-200 bg-slate-50 p-2" data-testid="goods-are-back-form">
      {rows.map((r) => {
        const info = locs[r.locationId];
        return (
          <div key={`${r.productId}-${r.locationId}-${r.lotId ?? ''}`} className="flex flex-wrap items-center gap-2">
            <span>
              {r.quantity} × {t('to', 'إلى')} <strong>{info?.name ?? r.locationId}</strong>
            </span>
            {info && !info.usable ? (
              <span role="alert" className="text-status-error-fg">
                {t('This location cannot hold stock now. Choose another one:', 'هذا الموقع لا يستطيع حمل المخزون الآن. اختر موقعاً آخر:')}
              </span>
            ) : (
              <span className="text-text-muted">{t('or another location:', 'أو موقع آخر:')}</span>
            )}
            <select
              className="rounded border border-slate-300 p-1"
              value={chosen[r.locationId] ?? ''}
              onChange={(e) => setChosen((c) => ({ ...c, [r.locationId]: e.target.value }))}
              data-testid="goods-are-back-location"
            >
              <option value="">{info?.usable ? t('Same location', 'الموقع نفسه') : t('Choose…', 'اختر…')}</option>
              {(options.data?.items ?? []).map((l) => (
                <option key={l.id} value={l.id}>
                  {l.fullPath || l.barcode}
                </option>
              ))}
            </select>
          </div>
        );
      })}
      {sure ? (
        <div className="flex items-center gap-2">
          <span className="font-medium">{t('Are you sure? The stock is put back now.', 'هل أنت متأكد؟ سيُعاد المخزون الآن.')}</span>
          <Button type="button" loading={mut.isPending} onClick={() => mut.mutate()} data-testid="goods-are-back-confirm">
            {t('Yes, put back', 'نعم، أعِد')}
          </Button>
          <Button type="button" variant="secondary" onClick={() => setSure(false)}>
            {t('Back', 'رجوع')}
          </Button>
        </div>
      ) : (
        <div className="flex gap-2">
          <Button type="button" disabled={missing.length > 0} onClick={() => setSure(true)} data-testid="goods-are-back-continue">
            {t('Continue', 'متابعة')}
          </Button>
          <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
            {t('Close', 'إغلاق')}
          </Button>
        </div>
      )}
    </div>
  );
}

function LiveShipment({
  orderId,
  rec,
  canAct,
  onDone,
  t,
  toast,
  carrierCostUsd,
}: {
  orderId: string;
  rec: OmsOrderCancellation;
  canAct: boolean;
  onDone: () => void;
  t: T;
  toast: ReturnType<typeof useToast>;
  carrierCostUsd?: string | null;
}) {
  const [note, setNote] = useState('');
  const mut = useMutation({
    mutationFn: () => OmsApi.markCancelShipmentHandled(orderId, note.trim()),
    onSuccess: () => {
      toast.success(t('Marked as handled.', 'تم التعليم كمعالَج.'));
      onDone();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <div role="alert" className="space-y-2 rounded border border-status-warning-border bg-status-warning-bg p-2 text-status-warning-fg" data-testid="cancellation-live-shipment">
      <p>
        {t(
          `The carrier shipment is still live (${rec.shipment?.providerCode ?? ''} ${rec.shipment?.awb ?? ''}). Cancel it with the carrier or get the goods back, then mark it handled.`,
          `ما زالت الشحنة قائمة لدى شركة الشحن (${rec.shipment?.providerCode ?? ''} ${rec.shipment?.awb ?? ''}). ألغها لدى الشركة أو استرجع البضاعة ثم علّمها كمعالَجة.`,
        )}
      </p>
      {/* FIN-0186: the carrier cost stays on the shipment and is never charged automatically; staff review it. */}
      {carrierCostUsd !== undefined ? (
        <p className="font-semibold" data-testid="cancelled-live-shipment-cost">
          {carrierCostUsd === null
            ? t('Carrier cost unknown: needs review', 'تكلفة شركة الشحن غير معروفة: تحتاج مراجعة')
            : t(
                `Carrier cost ${carrierCostUsd} USD on a cancelled order, needs review`,
                `تكلفة شحن ${carrierCostUsd} دولار على طلب ملغى، تحتاج مراجعة`,
              )}
        </p>
      ) : null}
      {canAct ? (
        <div className="flex flex-wrap items-center gap-2">
          <input
            className="min-w-[16rem] rounded border border-slate-300 p-1"
            placeholder={t('What was done (required)', 'ما الذي تم (إلزامي)')}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            data-testid="cancellation-handled-note"
          />
          <Button
            type="button"
            variant="secondary"
            disabled={note.trim().length < CANCEL_REASON_MIN}
            loading={mut.isPending}
            onClick={() => mut.mutate()}
            data-testid="cancellation-handled"
          >
            {t('Mark handled', 'علّم كمعالَجة')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

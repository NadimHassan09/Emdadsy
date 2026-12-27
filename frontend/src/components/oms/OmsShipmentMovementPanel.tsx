import { useEffect, useState, type ReactElement } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { OmsApi, type OmsOrderDetail, type OmsShipmentMovementEvent } from '../../api/oms';
import { QK } from '../../constants/query-keys';
import {
  movementEventLabel,
  movementRawCarrierText,
  type MovementEntrySelection,
  movementSourceLabel,
  movementStaffComment,
} from '../../lib/oms-movement-entry';
import { MovementCard, latestMovementIndex, movementHeadline } from '../../../../shared/design-system-next/lib/movement-card';
import { useToast } from '../ToastProvider';
import { movementStepKey } from '../../lib/oms-movement-style';
import { useWmsTranslation } from '../../lib/ui-i18n';
import { AddMovementEntryModal } from './AddMovementEntryModal';
import { Button } from '../Button';
import { Modal } from '../Modal';

type Props = {
  order: OmsOrderDetail;
};

/**
 * One line of the movement log. M1-01b (D-127): the EMDAD label is the title; the carrier's own text
 * is shown small and muted (carrier entries only); a staff comment is marked "Staff only" unless staff
 * shared it with the client (D-145); an entry that was stored but never applied to the order carries a
 * "Not applied" tag. D-145: the card itself is the shared one the client portal renders too.
 */
function MovementEventRow({
  event,
  isArabic,
  latest = false,
  onRemove,
}: {
  event: OmsShipmentMovementEvent;
  isArabic: boolean;
  latest?: boolean;
  /** Owner 2026-12-11: shown on staff entries when this user may change the movement. */
  onRemove?: () => void;
}): ReactElement {
  const raw = movementRawCarrierText(event);
  const staffComment = movementStaffComment(event);
  const carrierNote = !staffComment && event.notes ? event.notes : null;
  const chips = (
    <>
      <span
        className="max-w-[12rem] truncate rounded bg-slate-200/80 dark:bg-slate-700 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 dark:text-slate-300"
        data-testid="movement-source"
        title={movementSourceLabel(event, isArabic)}
      >
        {movementSourceLabel(event, isArabic)}
      </span>
      {event.recordedOnly ? (
        <span
          className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 dark:bg-amber-900/50 dark:text-amber-100"
          data-testid="movement-not-applied"
          title={
            event.notAppliedReason === 'out_of_order'
              ? isArabic
                ? 'من الناقل، لكنها لا تتبع ترتيب حركة الشحنة، فلا يراها العميل.'
                : 'From the carrier, but out of the movement order, so the client does not see it.'
              : isArabic
                ? 'سُجلت فقط ولم تُطبق على الطلب.'
                : 'Stored for staff only. It was not applied to the order.'
          }
        >
          {event.notAppliedReason === 'out_of_order'
            ? isArabic
              ? 'خارج الترتيب'
              : 'Out of order'
            : isArabic
              ? 'غير مطبّقة'
              : 'Not applied'}
        </span>
      ) : null}
    </>
  );
  return (
    <MovementCard
      timestamp={event.timestamp}
      isArabic={isArabic}
      styleKey={movementStepKey(event.labelKey)}
      color={event.color}
      title={movementHeadline(movementEventLabel(event, isArabic), event.deliveryCity)}
      latest={latest}
      chips={chips}
      location={event.location}
      actions={
        onRemove ? (
          <button
            type="button"
            onClick={onRemove}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-text-muted hover:bg-rose-50 hover:text-rose-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-rose-500 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
            aria-label={isArabic ? 'حذف هذه الحركة' : 'Delete this movement entry'}
            title={isArabic ? 'حذف هذه الحركة' : 'Delete this movement entry'}
            data-testid="movement-remove"
          >
            <i className="fa-solid fa-trash-can text-xs" aria-hidden="true" />
          </button>
        ) : null
      }
    >
      {raw ? (
        <p className="text-[11px] leading-snug text-text-muted" data-testid="movement-raw">
          {raw}
        </p>
      ) : null}
      {staffComment ? (
        <p className="text-xs leading-relaxed" data-testid="movement-staff-comment">
          <span className="me-1 rounded bg-black/5 px-1 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-text-muted dark:bg-white/10">
            {event.commentForClient
              ? isArabic
                ? 'يراه العميل'
                : 'Client sees it'
              : isArabic
                ? 'للموظفين فقط'
                : 'Staff only'}
          </span>
          {staffComment}
        </p>
      ) : null}
      {carrierNote ? <p className="text-xs opacity-85 leading-relaxed">{carrierNote}</p> : null}
    </MovementCard>
  );
}

export function OmsShipmentMovementPanel({ order }: Props): ReactElement {
  const { isArabic } = useWmsTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [copied, setCopied] = useState(false);
  const [addEntryOpen, setAddEntryOpen] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<OmsShipmentMovementEvent | null>(null);

  const { data, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ['oms-shipping-movement', order.id],
    queryFn: () => OmsApi.getShippingMovement(order.id),
    staleTime: 60 * 1000,
    retry: 1,
  });

  useEffect(() => {
    if (!data) return;
    void queryClient.invalidateQueries({ queryKey: [...QK.omsOrders, order.id] });
  }, [data, order.id, queryClient]);

  const awbPending = Boolean(data?.awbPending) || Boolean(order.awbPending);
  const historical = data?.shipmentState === 'cancelled' || data?.shipmentState === 'superseded';
  const cancellationUnconfirmed =
    Boolean(data?.cancellationUnconfirmed) || data?.lookupState === 'not_found';
  const awb = awbPending && !historical ? null : data?.awb || (!historical ? order.trackingNumber : data?.awb) || null;
  const carrierName = data?.providerName || order.shippingCarrierName || order.carrier || null;
  const events = data?.events || [];
  // D-145: the "Latest" badge goes on the newest card applied to the order, and only there.
  const latestIndex = latestMovementIndex(events);
  const errorMessage = data?.error;
  const infoMessage = data?.message;

  // M1-01b (D-127): the server says whether this user may add a staff entry to this order now.
  const canAddEntry = Boolean(data?.canAddEntry) && (data?.staffLabels?.length ?? 0) > 0;
  const addEntryMut = useMutation({
    mutationFn: (input: { selection: MovementEntrySelection; comment: string; commentForClient?: boolean }) =>
      input.commentForClient
        ? OmsApi.addMovementEntry(order.id, input.selection, input.comment, true)
        : OmsApi.addMovementEntry(order.id, input.selection, input.comment),
    onSuccess: () => {
      toast.success(isArabic ? 'تمت إضافة الحركة' : 'Movement entry added');
      setAddEntryOpen(false);
      void refetch();
      void queryClient.invalidateQueries({ queryKey: [...QK.omsOrders, order.id] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Owner 2026-12-11: remove a staff entry added by mistake (same permission as adding one).
  const removeEntryMut = useMutation({
    mutationFn: (entryId: string) => OmsApi.removeMovementEntry(order.id, entryId),
    onSuccess: () => {
      toast.success(isArabic ? 'تم حذف الحركة' : 'Movement entry deleted');
      setRemoveTarget(null);
      void refetch();
      void queryClient.invalidateQueries({ queryKey: [...QK.omsOrders, order.id] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const copyAwb = () => {
    if (!awb) return;
    navigator.clipboard.writeText(awb);
    setCopied(true);
    toast.success(isArabic ? 'تم نسخ رقم الشحنة' : 'Tracking number copied');
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <section
      aria-label={isArabic ? 'حركة الشحنة' : 'Shipment Movement'}
      className="overflow-hidden rounded-xl border border-border-subtle bg-surface-card shadow-sm"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle bg-surface-card-muted px-4 py-3 sm:px-5">
        <div className="flex items-center gap-3">
          <span
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-600 ring-1 ring-brand-100 dark:bg-brand-950/50 dark:text-brand-400 dark:ring-brand-900"
            aria-hidden="true"
          >
            <i className="fa-solid fa-route text-sm" />
          </span>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-text-strong">
                {isArabic ? 'حركة الشحنة' : 'Shipment Movement'}
              </h2>
              {carrierName && (
                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-text-muted dark:bg-surface-panel">
                  {carrierName}
                </span>
              )}
            </div>
            {awb ? (
              <div className="mt-0.5 flex items-center gap-1.5 text-xs text-text-muted">
                <span>{isArabic ? 'رقم التتبع:' : 'AWB:'}</span>
                <span className="font-mono font-medium text-text-strong select-all">{awb}</span>
                <button
                  type="button"
                  onClick={copyAwb}
                  title={isArabic ? 'نسخ رقم التتبع' : 'Copy tracking number'}
                  className="inline-flex items-center text-text-muted hover:text-text-strong transition-colors"
                >
                  <i className={`fa-solid ${copied ? 'fa-check text-success-600' : 'fa-copy'} text-[11px]`} />
                </button>
              </div>
            ) : data?.providerCode === 'SILA_SY' || order.shippingProviderCode === 'SILA_SY' ? (
              <div className="mt-0.5 text-xs text-text-muted">
                {isArabic ? 'رقم تتبع الناقل قيد الانتظار' : 'Carrier AWB pending'}
              </div>
            ) : null}
          </div>
        </div>

        {/* Action buttons */}
        <div className="flex items-center gap-2">
          {canAddEntry ? (
            <button
              type="button"
              onClick={() => setAddEntryOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border-default bg-surface-card px-3 py-1.5 text-xs font-medium text-text-subtle transition-all hover:bg-surface-hover hover:text-text-strong"
              data-testid="add-movement-entry-button"
            >
              <i className="fa-solid fa-plus text-[11px]" aria-hidden="true" />
              <span>{isArabic ? 'إضافة حركة' : 'Add movement entry'}</span>
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => refetch()}
            disabled={isFetching}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border-default bg-surface-card px-3 py-1.5 text-xs font-medium text-text-subtle transition-all hover:bg-surface-hover hover:text-text-strong disabled:opacity-50"
            title={isArabic ? 'تحديث حركة الشحنة' : 'Refresh shipment movement'}
          >
            <i className={`fa-solid fa-arrows-rotate text-[11px] ${isFetching ? 'fa-spin' : ''}`} aria-hidden="true" />
            <span>{isArabic ? 'تحديث' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="p-4 sm:p-5">
        {isLoading ? (
          <div className="space-y-3" aria-busy="true">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="flex animate-pulse items-center gap-4 rounded-lg border border-border-subtle/60 p-4"
              >
                <div className="w-28 space-y-1.5">
                  <div className="h-3 w-20 rounded bg-slate-200 dark:bg-slate-700" />
                  <div className="h-3 w-14 rounded bg-slate-200 dark:bg-slate-700" />
                </div>
                <div className="flex-1 space-y-2">
                  <div className="h-4 w-3/4 rounded bg-slate-200 dark:bg-slate-700" />
                  <div className="h-3 w-1/3 rounded bg-slate-200 dark:bg-slate-700" />
                </div>
              </div>
            ))}
          </div>
        ) : historical ? (
          <div className="space-y-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 text-sm text-slate-800 dark:border-slate-700 dark:bg-slate-900/40 dark:text-slate-200">
              <p className="font-medium">
                {data?.shipmentState === 'superseded'
                  ? isArabic
                    ? 'هذه الشحنة استُبدلت ولم تعد الشحنة النشطة.'
                    : 'This shipment was replaced and is no longer the active assignment.'
                  : isArabic
                    ? 'هذه الشحنة لم تعد نشطة. رقم التتبع محفوظ للمراجعة.'
                    : 'This shipment is no longer active. The AWB is kept for audit.'}
              </p>
              {awb ? (
                <p className="mt-1 font-mono text-xs text-text-muted">
                  {isArabic ? 'رقم التتبع السابق:' : 'Historical AWB:'} {awb}
                </p>
              ) : null}
              {infoMessage ? <p className="mt-1 text-xs opacity-80">{infoMessage}</p> : null}
            </div>
            {events.length > 0 ? (
              <div className="space-y-3">
                {events.map((event: OmsShipmentMovementEvent, idx: number) => (
                  <MovementEventRow key={`${event.timestamp}-${idx}`} event={event} isArabic={isArabic} />
                ))}
              </div>
            ) : null}
          </div>
        ) : cancellationUnconfirmed ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-sm text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
            <div className="flex items-start gap-3">
              <i className="fa-solid fa-circle-exclamation text-base text-amber-600 mt-0.5 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-medium">
                  {isArabic
                    ? 'بابل لم تُرجع هذه الشحنة. الإلغاء غير مؤكد، وما زالت مرتبطة بهذا الطلب.'
                    : 'Babel did not return this shipment. Cancellation is not confirmed, and the current assignment stays in place.'}
                </p>
                <p className="mt-1 text-xs opacity-80">
                  {isArabic
                    ? 'لا يمكن اعتبار الشحنة ملغاة من رسالة "Shipment not found" وحدها. أعد المحاولة، أو استبدل الناقل من تفاصيل الشحن إذا ألغيت الشحنة يدوياً في بوابة بابل.'
                    : 'A “Shipment not found” response is not a confirmed cancellation. Retry, or replace the carrier from Shipping Details if you cancelled it in the Babel portal.'}
                </p>
                <button
                  type="button"
                  onClick={() => refetch()}
                  className="mt-2.5 inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 underline hover:text-amber-950 dark:text-amber-300"
                >
                  <i className="fa-solid fa-rotate-right text-[10px]" />
                  <span>{isArabic ? 'إعادة المحاولة' : 'Try again'}</span>
                </button>
              </div>
            </div>
          </div>
        ) : isError || errorMessage ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-sm text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
            <div className="flex items-start gap-3">
              <i className="fa-solid fa-circle-exclamation text-base text-amber-600 mt-0.5 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-medium">
                  {isArabic
                    ? 'تعذر الحصول على حركة الشحنة من الناقل حالياً.'
                    : 'Unable to fetch shipment movement from the shipping carrier at this moment.'}
                </p>
                {errorMessage && (
                  <p className="mt-1 text-xs opacity-80">{errorMessage}</p>
                )}
                <button
                  type="button"
                  onClick={() => refetch()}
                  className="mt-2.5 inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 underline hover:text-amber-950 dark:text-amber-300"
                >
                  <i className="fa-solid fa-rotate-right text-[10px]" />
                  <span>{isArabic ? 'إعادة المحاولة' : 'Try again'}</span>
                </button>
              </div>
            </div>
          </div>
        ) : events.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-8 text-center">
            <div className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-400 dark:bg-surface-panel dark:text-slate-500">
              <i className="fa-solid fa-box-archive text-lg" aria-hidden="true" />
            </div>
            <p className="mt-3 text-sm font-medium text-text-strong">
              {infoMessage || (isArabic ? 'لا توجد بيانات لحركة الشحنة حالياً.' : 'No shipment movement data available currently.')}
            </p>
            <p className="mt-1 max-w-sm text-xs text-text-muted">
              {isArabic
                ? 'يتم عرض حركة الشحنة تلقائياً بمجرد استلام وتحديث أحداث التتبع من الناقل.'
                : 'Shipment movements will be shown here as soon as tracking updates are received from the carrier.'}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {events.map((event: OmsShipmentMovementEvent, idx: number) => (
              <MovementEventRow
                key={`${event.timestamp}-${idx}`}
                event={event}
                isArabic={isArabic}
                latest={idx === latestIndex}
                onRemove={
                  canAddEntry && event.removable && event.entryId ? () => setRemoveTarget(event) : undefined
                }
              />
            ))}
          </div>
        )}
      </div>
      {canAddEntry ? (
        <AddMovementEntryModal
          open={addEntryOpen}
          labels={data?.staffLabels ?? []}
          busy={addEntryMut.isPending}
          isArabic={isArabic}
          onClose={() => setAddEntryOpen(false)}
          onConfirm={(selection, comment, commentForClient) => addEntryMut.mutate({ selection, comment, commentForClient })}
        />
      ) : null}
      <Modal
        open={removeTarget !== null}
        onClose={() => !removeEntryMut.isPending && setRemoveTarget(null)}
        title={isArabic ? 'حذف حركة الشحنة' : 'Delete movement entry'}
        footer={
          <>
            <Button
              type="button"
              variant="danger"
              loading={removeEntryMut.isPending}
              onClick={() => removeTarget?.entryId && removeEntryMut.mutate(removeTarget.entryId)}
              data-testid="movement-remove-confirm"
            >
              {isArabic ? 'حذف' : 'Delete'}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={removeEntryMut.isPending}
              onClick={() => setRemoveTarget(null)}
            >
              {isArabic ? 'إلغاء' : 'Cancel'}
            </Button>
          </>
        }
      >
        <div className="space-y-2 text-sm" data-testid="movement-remove-dialog">
          <p className="font-semibold">{removeTarget ? movementEventLabel(removeTarget, isArabic) : ''}</p>
          <p>
            {isArabic
              ? 'ستُحذف هذه الحركة من سجل الشحنة لدى الموظفين والعميل. لا تتغير حالة الطلب.'
              : 'This entry is removed from the shipment movement for staff and the client. The order status does not change.'}
          </p>
        </div>
      </Modal>
    </section>
  );
}

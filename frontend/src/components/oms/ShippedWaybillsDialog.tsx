import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import { OmsApi, type WaybillPdfResult } from '../../api/oms';
import { QK } from '../../constants/query-keys';
import { serverMessageIn, waybillDialogPlan, type WaybillReadiness } from '../../lib/oms-shipping-actions';
import { waybillCutWarning, waybillDownloadMessage } from '../../lib/oms-waybill-selection';
import { Button } from '../Button';
import { Modal } from '../Modal';
import { useToast } from '../ToastProvider';

/**
 * Client 2026-12-16: after shipping through a carrier there was no way to get the waybills of the
 * orders just shipped, so staff printed them one by one and some were forgotten or printed twice.
 * The server decides which orders can print (M2-07). The answer shows once, in a note beside the
 * button; only a file that was cut short also raises a toast.
 */
export function useWaybillDownload(isArabic: boolean) {
  const toast = useToast();
  const [busy, setBusy] = useState<'download' | 'print' | null>(null);
  const [note, setNote] = useState<{ tone: 'ok' | 'warning'; text: string } | null>(null);

  const run = async (orderIds: string[], mode: 'download' | 'print'): Promise<WaybillPdfResult | null> => {
    if (busy || orderIds.length === 0) return null;
    setBusy(mode);
    setNote(null);
    try {
      const result = await OmsApi.downloadWaybillsPdf(orderIds, mode);
      const text = waybillDownloadMessage(result, isArabic);
      const someSkipped = Object.values(result.skipped).some((count) => (count ?? 0) > 0);
      setNote({ tone: someSkipped ? 'warning' : 'ok', text });
      const cut = waybillCutWarning(result, isArabic);
      if (cut) toast.error(cut);
      return result;
    } catch (e) {
      const text =
        e instanceof Error && e.message
          ? serverMessageIn(e.message, isArabic)
          : isArabic
            ? 'فشل تجهيز بوالص الشحن'
            : 'Failed to prepare waybills';
      setNote({ tone: 'warning', text });
      return null;
    } finally {
      setBusy(null);
    }
  };

  return { busy, note, run, clearNote: () => setNote(null) };
}

export function WaybillNote({ note }: { note: { tone: 'ok' | 'warning'; text: string } | null }) {
  if (!note) return null;
  return (
    <p
      role="status"
      data-testid="shipped-waybills-note"
      className={`rounded-lg border px-3 py-2 text-sm ${
        note.tone === 'ok'
          ? 'border-status-success-border bg-status-success-bg text-status-success-fg'
          : 'border-status-warning-border bg-status-warning-bg text-status-warning-fg'
      }`}
    >
      {note.text}
    </p>
  );
}

/** Sila sends its tracking number a minute or two after the shipment; stop checking after 10 min. */
const STOP_CHECKING_AFTER_MS = 10 * 60_000;
const NAMES_SHOWN = 3;

export type ConfirmFailure = { orderNumber: string; message: string };

type Props = {
  /** The orders whose shipping was just confirmed; empty = closed. */
  orderIds: string[];
  /** Orders whose confirm failed in the same run; they stay in shipping details. */
  failures?: ConfirmFailure[];
  isArabic: boolean;
  onClose: () => void;
  /** How often to check again while a waybill waits for its tracking number. */
  pollMs?: number;
};

function namesOf(items: readonly WaybillReadiness[], isArabic: boolean): string {
  const shown = items.slice(0, NAMES_SHOWN).map((item) => item.orderNumber);
  const more = items.length - shown.length;
  const sep = isArabic ? '، ' : ', ';
  if (more <= 0) return shown.join(sep);
  return shown.join(sep) + (isArabic ? ` و${more} غيرها` : ` and ${more} more`);
}

/**
 * Client 2026-12-16, walked through as staff use it after "Confirm shipping complete":
 * - it checks by itself which waybills can print, so nobody guesses when to try again (and the
 *   PDF route's 10-a-minute limit is never used up by retries);
 * - it downloads the ready ones, then only the rest when they arrive: never the same one twice;
 * - it says where to find them later if he closes it, and lists any order whose confirm failed.
 */
export function ShippedWaybillsDialog({ orderIds, failures = [], isArabic, onClose, pollMs = 10_000 }: Props) {
  const qc = useQueryClient();
  const { busy, note, run, clearNote } = useWaybillDownload(isArabic);
  const key = orderIds.join(',');
  const open = orderIds.length > 0;
  const [downloaded, setDownloaded] = useState<ReadonlySet<string>>(new Set());
  const [openedAt, setOpenedAt] = useState(() => Date.now());

  useEffect(() => {
    setDownloaded(new Set());
    setOpenedAt(Date.now());
  }, [key]);

  const readiness = useQuery({
    queryKey: ['oms-waybill-readiness', key],
    queryFn: () => OmsApi.waybillReadiness(orderIds),
    enabled: open,
    gcTime: 0,
    refetchInterval: (query) => {
      const items = query.state.data;
      if (!items) return false;
      const stillWaiting = items.some((item) => !item.printable && item.reason === 'awaiting_carrier_tracking');
      return stillWaiting && Date.now() - openedAt < STOP_CHECKING_AFTER_MS ? pollMs : false;
    },
  });

  const items = readiness.data ?? [];
  const plan = waybillDialogPlan(items, downloaded);
  // When more waybills become ready, the note about the previous download is out of date.
  const readyCount = plan.ready.length;
  const lastReady = useRef(readyCount);
  useEffect(() => {
    if (readyCount > lastReady.current) clearNote();
    lastReady.current = readyCount;
    // clearNote is a fresh closure each render; only the count matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readyCount]);
  const stoppedChecking =
    plan.waiting.length > 0 && !readiness.isFetching && Date.now() - openedAt >= STOP_CHECKING_AFTER_MS;
  // While a waybill waits for its number, only the not-yet-downloaded ones are offered: a "download
  // again" then would print the first ones twice. "Download again" comes only once all are done.
  const target =
    plan.toDownload.length > 0 ? plan.toDownload : plan.waiting.length === 0 ? plan.ready : [];
  const count = orderIds.length;

  const take = async (mode: 'download' | 'print') => {
    const result = await run(target, mode);
    if (!result) return;
    const skipped = Object.values(result.skipped).reduce((sum, n) => sum + (n ?? 0), 0);
    if (skipped === 0) setDownloaded((prev) => new Set([...prev, ...target]));
    else void readiness.refetch(); // the server's answer changed since the last check
  };

  const close = () => {
    if (busy) return;
    clearNote();
    // The list then shows the new step («إكمال الإرسال») and the waybills ready since.
    void qc.invalidateQueries({ queryKey: QK.omsOrders });
    onClose();
  };

  const label = (() => {
    if (plan.toDownload.length > 0) {
      return downloaded.size > 0
        ? isArabic ? `تحميل المتبقية (${plan.toDownload.length})` : `Download the rest (${plan.toDownload.length})`
        : isArabic ? `تحميل البوالص (${plan.toDownload.length})` : `Download waybills (${plan.toDownload.length})`;
    }
    if (plan.waiting.length > 0) {
      return isArabic
        ? `بانتظار رقم التتبع (${plan.waiting.length})`
        : `Waiting for tracking (${plan.waiting.length})`;
    }
    if (plan.ready.length > 0) return isArabic ? `تحميل مرة أخرى (${plan.ready.length})` : `Download again (${plan.ready.length})`;
    return isArabic ? 'تحميل البوالص (0)' : 'Download waybills (0)';
  })();

  return (
    <Modal
      open={open}
      onClose={close}
      title={isArabic ? `تم تأكيد اكتمال الشحن لـ ${count} طلب` : `Shipping confirmed for ${count} order(s)`}
      footer={
        <>
          <Button
            type="button"
            data-testid="shipped-waybills-download"
            loading={busy === 'download'}
            disabled={busy !== null || target.length === 0}
            onClick={() => void take('download')}
            className="gap-2"
          >
            <i className="fa-solid fa-download text-xs" aria-hidden />
            {label}
          </Button>
          <Button
            type="button"
            variant="secondary"
            loading={busy === 'print'}
            disabled={busy !== null || target.length === 0}
            onClick={() => void take('print')}
            className="gap-2"
          >
            <i className="fa-solid fa-print text-xs" aria-hidden />
            {isArabic ? 'طباعة' : 'Print'}
          </Button>
          <Button type="button" variant="ghost" disabled={busy !== null} onClick={close}>
            {isArabic ? 'إغلاق' : 'Close'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" dir={isArabic ? 'rtl' : 'ltr'} data-testid="shipped-waybills-dialog">
        <div data-testid="shipped-waybills-status" aria-live="polite" className="flex flex-col gap-1.5">
          {!readiness.data ? (
            <p className="flex items-center gap-2 text-sm text-text-muted">
              <i className="fa-solid fa-circle-notch fa-spin text-xs" aria-hidden />
              {readiness.isError
                ? isArabic ? 'تعذر التحقق من البوالص. أعد المحاولة.' : 'Could not check the waybills. Try again.'
                : isArabic ? 'جاري التحقق من جاهزية البوالص…' : 'Checking which waybills are ready…'}
            </p>
          ) : plan.allDownloaded ? (
            <p className="flex items-center gap-2 text-sm font-semibold text-status-success-fg">
              <i className="fa-solid fa-circle-check" aria-hidden />
              {isArabic ? `تم تحميل كل البوالص (${plan.ready.length}).` : `All waybills downloaded (${plan.ready.length}).`}
            </p>
          ) : plan.waiting.length === 0 && plan.notReady.length === 0 ? (
            <p className="flex items-center gap-2 text-sm font-semibold text-status-success-fg">
              <i className="fa-solid fa-circle-check" aria-hidden />
              {downloaded.size > 0
                ? isArabic
                  ? `وصلت البقية: ${plan.toDownload.length} جاهزة للتحميل.`
                  : `The rest arrived: ${plan.toDownload.length} ready to download.`
                : isArabic
                  ? `البوالص جاهزة: ${plan.ready.length}.`
                  : `Waybills ready: ${plan.ready.length}.`}
            </p>
          ) : (
            <>
              <p className="flex items-center gap-2 text-sm font-semibold text-text-strong">
                {plan.waiting.length > 0 && !stoppedChecking && (
                  <i className="fa-solid fa-circle-notch fa-spin text-xs text-status-warning-fg" aria-hidden />
                )}
                {downloaded.size > 0
                  ? isArabic
                    ? `تم تحميل ${downloaded.size} من ${items.length}.`
                    : `${downloaded.size} of ${items.length} downloaded.`
                  : isArabic
                    ? `جاهزة ${plan.ready.length} من ${items.length}.`
                    : `${plan.ready.length} of ${items.length} ready.`}
              </p>
              {plan.waiting.length > 0 && (
                <p className="text-sm text-status-warning-fg">
                  {isArabic
                    ? `بانتظار رقم التتبع من شركة الشحن: ${namesOf(plan.waiting, true)}.`
                    : `Waiting for the carrier's tracking number: ${namesOf(plan.waiting, false)}.`}{' '}
                  {stoppedChecking
                    ? ''
                    : isArabic ? 'نتحقق تلقائياً كل بضع ثوانٍ.' : 'Checking again every few seconds.'}
                </p>
              )}
              {plan.notReady.length > 0 && (
                <p className="text-sm text-text-muted">
                  {isArabic
                    ? `لا تُطبع الآن: ${namesOf(plan.notReady, true)}.`
                    : `Cannot print now: ${namesOf(plan.notReady, false)}.`}
                </p>
              )}
              {plan.waiting.length > 0 && (
                <p className="text-xs text-text-muted">
                  {isArabic
                    ? 'يمكنك إغلاق النافذة؛ ستجدها لاحقاً عند تحديد الطلبات ثم «تحميل البوالص» في قائمة الطلبات.'
                    : 'You can close this; later, select the orders and use "Download waybills" in the order list.'}
                </p>
              )}
              {stoppedChecking && (
                <div>
                  <Button type="button" variant="secondary" size="sm" onClick={() => void readiness.refetch()}>
                    {isArabic ? 'تحقق الآن' : 'Check now'}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
        <WaybillNote note={note} />
        {failures.length > 0 && (
          <div
            data-testid="shipped-waybills-failed"
            className="rounded-lg border border-status-error-border bg-status-error-bg px-3 py-2 text-sm text-status-error-fg"
          >
            <p className="font-semibold">
              {isArabic
                ? `تعذر تأكيد اكتمال الشحن لـ ${failures.length} طلب، وما زالت في «تفاصيل الشحن» ويمكن تأكيدها من القائمة:`
                : `Shipping could not be confirmed for ${failures.length} order(s); they stay in shipping details and can be confirmed from the list:`}
            </p>
            <ul className="mt-1 list-disc ps-5">
              {failures.slice(0, 5).map((failure) => (
                <li key={failure.orderNumber}>
                  <span dir="ltr" className="font-mono">{failure.orderNumber}</span>: {serverMessageIn(failure.message, isArabic)}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Modal>
  );
}

import { useState } from 'react';

import { OmsApi } from '../../api/oms';
import { serverMessageIn } from '../../lib/oms-shipping-actions';
import { waybillCutWarning, waybillDownloadMessage } from '../../lib/oms-waybill-selection';
import { Button } from '../Button';
import { Modal } from '../Modal';
import { useToast } from '../ToastProvider';

/**
 * Client 2026-12-16: after shipping through a carrier there was no way to get the waybills of the
 * orders just shipped, so staff printed them one by one and some were forgotten or printed twice.
 * The server decides which of the orders can print (M2-07); a carrier waybill waits for the carrier's
 * tracking number, which Sila sends a minute or two after the shipment. The last answer stays on
 * screen so he can try again from the same place.
 */
export function useWaybillDownload(isArabic: boolean) {
  const toast = useToast();
  const [busy, setBusy] = useState<'download' | 'print' | null>(null);
  const [note, setNote] = useState<{ tone: 'ok' | 'warning'; text: string } | null>(null);

  const run = async (orderIds: string[], mode: 'download' | 'print') => {
    if (busy || orderIds.length === 0) return;
    setBusy(mode);
    setNote(null);
    try {
      const result = await OmsApi.downloadWaybillsPdf(orderIds, mode);
      const text = waybillDownloadMessage(result, isArabic);
      const someSkipped = Object.values(result.skipped).some((count) => (count ?? 0) > 0);
      // The answer shows once, in the note beside the button (no second copy as a toast).
      setNote({ tone: someSkipped ? 'warning' : 'ok', text });
      const cut = waybillCutWarning(result, isArabic);
      if (cut) toast.error(cut);
    } catch (e) {
      const text =
        e instanceof Error && e.message
          ? serverMessageIn(e.message, isArabic)
          : isArabic
            ? 'فشل تجهيز بوالص الشحن'
            : 'Failed to prepare waybills';
      setNote({ tone: 'warning', text });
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

type Props = {
  /** The orders whose shipping was just confirmed; empty = closed. */
  orderIds: string[];
  isArabic: boolean;
  onClose: () => void;
};

export function ShippedWaybillsDialog({ orderIds, isArabic, onClose }: Props) {
  const { busy, note, run, clearNote } = useWaybillDownload(isArabic);
  const count = orderIds.length;
  const close = () => {
    if (busy) return;
    clearNote();
    onClose();
  };

  return (
    <Modal
      open={count > 0}
      onClose={close}
      title={isArabic ? `تم تأكيد اكتمال الشحن لـ ${count} طلب` : `Shipping confirmed for ${count} order(s)`}
      footer={
        <>
          <Button
            type="button"
            data-testid="shipped-waybills-download"
            loading={busy === 'download'}
            disabled={busy !== null}
            onClick={() => void run(orderIds, 'download')}
            className="gap-2"
          >
            <i className="fa-solid fa-download text-xs" aria-hidden />
            {isArabic ? `تحميل البوالص (${count})` : `Download waybills (${count})`}
          </Button>
          <Button
            type="button"
            variant="secondary"
            loading={busy === 'print'}
            disabled={busy !== null}
            onClick={() => void run(orderIds, 'print')}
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
        <p className="text-sm text-text-strong">
          {isArabic
            ? 'حمّل بوالص هذه الطلبات الآن في ملف واحد.'
            : 'Download the waybills of these orders now, in one file.'}
        </p>
        <p className="text-xs text-text-muted">
          {isArabic
            ? 'بوليصة شركة الشحن تحتاج رقم التتبع من الشركة، وقد يصل بعد دقيقة أو دقيقتين. إن لم تجهز بوليصة بعد، أعد المحاولة من هنا.'
            : "A carrier waybill needs the carrier's tracking number, which can take a minute or two. If one is not ready yet, try again from here."}
        </p>
        <WaybillNote note={note} />
      </div>
    </Modal>
  );
}

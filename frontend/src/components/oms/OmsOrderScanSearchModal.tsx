import { useCallback, useEffect, useRef, useState } from 'react';

import { useBarcodeCamera, useScanQueue } from '../../hooks/useBarcodeCamera';
import { ORDER_SCAN_FORMATS } from '../../lib/scanner/formats';
import { addScanToList, alreadyRecorded, scanKey, type ScanRow } from '../../lib/scanner/scan-list';
import { cleanScanText } from '../../lib/scanner/scan-text';
import { Button } from '../Button';
import { Modal } from '../Modal';
import { ScanCameraView } from '../scanner/ScanCameraView';
import { ScanResultList } from '../scanner/ScanResultList';
import { isArabicUi } from '../../lib/ui-text';

function playSuccessChime() {
  try {
    const AudioContextClass =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();
    const tone = () => {
      const now = ctx.currentTime;

      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.15, now);
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.25);

      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(784, now); // G5
      osc1.connect(gain);
      osc1.start(now);
      osc1.stop(now + 0.1);

      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(1046.5, now + 0.1); // C6
      osc2.connect(gain);
      osc2.start(now + 0.1);
      osc2.stop(now + 0.25);

      gain.connect(ctx.destination);
    };
    if (ctx.state === 'suspended') {
      void ctx.resume().then(tone).catch(() => undefined);
      return;
    }
    tone();
  } catch {
    /* ignore */
  }
}

export type OmsScanResult = { ok: boolean; message: string };

interface OmsOrderScanSearchModalProps {
  open: boolean;
  onClose: () => void;
  onScan: (scannedText: string) => void | Promise<OmsScanResult | void>;
  isArabic?: boolean;
  /** Stay open after each scan so the next waybill can be scanned immediately. */
  keepOpen?: boolean;
  title?: string;
  hint?: string;
  submitLabel?: string;
}

export function OmsOrderScanSearchModal({
  open,
  onClose,
  onScan,
  isArabic = isArabicUi(),
  keepOpen = false,
  title,
  hint,
  submitLabel,
}: OmsOrderScanSearchModalProps) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const onScanRef = useRef(onScan);
  const onCloseRef = useRef(onClose);
  onScanRef.current = onScan;
  onCloseRef.current = onClose;

  const [manualCode, setManualCode] = useState('');
  const [detectedCode, setDetectedCode] = useState<string | null>(null);
  const [rows, setRows] = useState<ScanRow[]>([]);
  const rowsRef = useRef<ScanRow[]>([]);
  const [acceptedCount, setAcceptedCount] = useState(0);
  /** One-order search: stop reading after the first code. */
  const [done, setDone] = useState(false);
  const doneRef = useRef(false);

  const pushRow = useCallback((row: ScanRow) => {
    const next = addScanToList(rowsRef.current, row).list;
    rowsRef.current = next;
    setRows(next);
  }, []);

  /** keepOpen: record one code after another; every result goes in the list. */
  const recordCode = useCallback(
    async (code: string) => {
      const key = scanKey(code);
      if (alreadyRecorded(rowsRef.current, key)) {
        pushRow({ key, code, ok: true, message: code, at: Date.now() });
        return;
      }
      setDetectedCode(code);
      let outcome: OmsScanResult;
      try {
        const result = await onScanRef.current(code);
        outcome = result && typeof result === 'object' ? result : { ok: true, message: code };
      } catch (error) {
        outcome = { ok: false, message: error instanceof Error && error.message ? error.message : code };
      }
      setDetectedCode(null);
      pushRow({ key, code, ok: outcome.ok, message: outcome.message || code, at: Date.now() });
      if (outcome.ok) {
        playSuccessChime();
        setAcceptedCount((n) => n + 1);
      }
    },
    [pushRow],
  );
  const { enqueue, reset: resetQueue } = useScanQueue(recordCode);

  const handleCode = useCallback(
    (raw: string) => {
      const code = cleanScanText(raw);
      if (!code) return;
      if (keepOpen) {
        enqueue(code);
        return;
      }
      if (doneRef.current) return;
      doneRef.current = true;
      setDone(true);
      setDetectedCode(code);
      void (async () => {
        try {
          await onScanRef.current(code);
          playSuccessChime();
          setTimeout(() => onCloseRef.current(), 400);
        } catch {
          onCloseRef.current();
        }
      })();
    },
    [keepOpen, enqueue],
  );

  const camera = useBarcodeCamera({
    active: open,
    formats: ORDER_SCAN_FORMATS,
    onDetect: (hit) => handleCode(hit.text),
    paused: done,
    isArabic,
  });

  useEffect(() => {
    if (!open) return;
    setManualCode('');
    setDetectedCode(null);
    setRows([]);
    rowsRef.current = [];
    setAcceptedCount(0);
    setDone(false);
    doneRef.current = false;
    resetQueue();
  }, [open, resetQueue]);

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualCode.trim()) return;
    handleCode(manualCode);
    setManualCode('');
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        title ??
        (isArabic ? 'بحث عن طلب عبر المسح (QR Code / باركود)' : 'Search Order by Scan (QR / Barcode)')
      }
      widthClass="max-w-lg"
      footer={
        <div className="flex w-full items-center justify-between gap-3">
          <span className="text-xs text-text-faint">
            {acceptedCount > 0
              ? isArabic
                ? `${acceptedCount} تم تسجيلها`
                : `${acceptedCount} recorded`
              : isArabic
                ? 'مسح سريع لبوالص الشحن'
                : 'Waybill fast scan'}
          </span>
          <Button variant="secondary" onClick={onClose}>
            {keepOpen ? t('Done', 'تم') : t('Cancel', 'إلغاء')}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="text-xs text-text-muted">
          {hint ??
            t(
              'Point camera at the waybill QR code or barcode to filter and locate the order instantly.',
              'وجّه الكاميرا نحو QR Code أو الباركود على بوليصة الشحن للانتقال وتصفية الطلب مباشرة.',
            )}
        </p>

        <ScanCameraView
          camera={camera}
          isArabic={isArabic}
          overlay={
            detectedCode ? (
              <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20 flex items-center gap-2 rounded-xl bg-emerald-950/85 px-3 py-2 text-white backdrop-blur-sm">
                <i className="fa-solid fa-circle-check text-emerald-400" aria-hidden />
                <span className="truncate font-mono text-sm font-bold">{detectedCode}</span>
                <span className="ms-auto shrink-0 text-xs text-emerald-200">
                  {keepOpen ? t('Recording…', 'جاري التسجيل…') : t('Filtering…', 'جاري التصفية…')}
                </span>
              </div>
            ) : null
          }
        />

        {/* Typed code, or a USB/Bluetooth scanner that types and presses Enter */}
        <form onSubmit={handleManualSubmit} className="flex gap-2">
          <div className="relative flex-1">
            <i
              className="fa-solid fa-barcode absolute left-3 top-1/2 -translate-y-1/2 text-xs text-text-faint"
              aria-hidden
            />
            <input
              type="text"
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder={t(
                'Or enter order # / use barcode scanner gun…',
                'أو أدخل رقم الطلب / استخدم قارئ الباركود…',
              )}
              className="w-full rounded-xl border border-border bg-surface px-9 py-2 text-sm text-text-body placeholder:text-text-faint focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
            />
          </div>
          <Button type="submit" variant="primary" disabled={!manualCode.trim()} className="shrink-0">
            {submitLabel ?? t('Search', 'بحث')}
          </Button>
        </form>

        {keepOpen ? (
          <ScanResultList
            isArabic={isArabic}
            items={rows.map((r) => ({
              key: r.key,
              status: r.ok ? 'ok' : 'error',
              text: r.message,
              duplicate: r.duplicate,
            }))}
          />
        ) : null}
      </div>
    </Modal>
  );
}

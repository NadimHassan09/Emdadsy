import { useCallback, useEffect, useRef, useState } from 'react';

import { OmsReturnsApi, type OmsConfirmReturnByScanResponse } from '../api/oms';
import { useBarcodeCamera, useScanQueue } from '../hooks/useBarcodeCamera';
import { ORDER_SCAN_FORMATS } from '../lib/scanner/formats';
import { addScanToList, alreadyRecorded, scanKey } from '../lib/scanner/scan-list';
import { cleanScanText } from '../lib/scanner/scan-text';
import { Button } from './Button';
import { Modal } from './Modal';
import { ScanCameraView } from './scanner/ScanCameraView';
import { ScanResultList } from './scanner/ScanResultList';
import { isArabicUi } from '../lib/ui-text';

// Audio feedback using Web Audio API (zero external assets needed)
function playFeedbackSound(type: 'success' | 'warning' | 'error') {
  try {
    const AudioContextClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();
    const now = ctx.currentTime;

    if (type === 'success') {
      // Pleasant high-pitch double chime
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.15, now);
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.28);

      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(880, now); // A5
      osc1.connect(gain);
      osc1.start(now);
      osc1.stop(now + 0.12);

      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(1318.51, now + 0.12); // E6
      osc2.connect(gain);
      osc2.start(now + 0.12);
      osc2.stop(now + 0.28);

      gain.connect(ctx.destination);
    } else if (type === 'warning') {
      // Warm neutral double tone
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.25);
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(587.33, now); // D5
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.25);
    } else {
      // Low buzzer tone
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.2, now);
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.3);
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(220, now); // A3
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.3);
    }
  } catch {
    // AudioContext blocked or not supported
  }
}

export interface ScannedItemLog {
  id: string;
  time: string;
  rawCode: string;
  orderNumber?: string;
  returnNumber?: string;
  clientName?: string;
  action?: 'confirmed' | 'already_completed' | 'created_and_confirmed' | 'failed';
  message: string;
  status: 'success' | 'warning' | 'error';
}

/** A log line in the session list (M2-06: one line per code, repeats marked). */
type LogRow = ScannedItemLog & { key: string; ok: boolean; at: number; code: string; duplicate?: boolean };

interface ConfirmReturnByScanModalProps {
  open: boolean;
  onClose: () => void;
  isArabic?: boolean;
  onRefreshNeeded?: () => void;
}

export function ConfirmReturnByScanModal({
  open,
  onClose,
  isArabic = isArabicUi(),
  onRefreshNeeded,
}: ConfirmReturnByScanModalProps) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const [manualCode, setManualCode] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [logs, setLogs] = useState<LogRow[]>([]);
  const logsRef = useRef<LogRow[]>([]);
  const hasNewConfirmedRef = useRef(false);

  const pushLog = useCallback((row: LogRow) => {
    const next = addScanToList(logsRef.current, row).list;
    logsRef.current = next;
    setLogs(next);
  }, []);

  const processCode = useCallback(
    async (code: string) => {
      const key = scanKey(code);
      const timeStr = new Date().toLocaleTimeString(isArabic ? 'ar-SA' : 'en-US', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      const base = { id: `${Date.now()}-${Math.random()}`, time: timeStr, rawCode: code, code, key, at: Date.now() };

      // Already confirmed in this session: do not send it to the server again.
      if (alreadyRecorded(logsRef.current, key)) {
        playFeedbackSound('warning');
        pushLog({ ...base, ok: true, status: 'warning', message: '' });
        return;
      }

      setIsSubmitting(true);
      try {
        const res: OmsConfirmReturnByScanResponse = await OmsReturnsApi.confirmReturnByScan(code);
        const already = res.action === 'already_completed';
        playFeedbackSound(already ? 'warning' : 'success');
        if (!already) hasNewConfirmedRef.current = true;
        pushLog({
          ...base,
          ok: true,
          orderNumber: res.orderNumber,
          returnNumber: res.returnNumber,
          clientName: res.clientName,
          action: res.action,
          status: already ? 'warning' : 'success',
          message:
            res.message ||
            (already
              ? t('Already completed.', 'المرتجع مكتمل مسبقاً.')
              : t('Confirmed & restocked.', 'تم استلام وتأكيد المرتجع بنجاح.')),
        });
      } catch (err: unknown) {
        playFeedbackSound('error');
        const errMessage =
          (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
          (err instanceof Error ? err.message : String(err)) ||
          t('Failed to process code.', 'فشل التحقق من الرمز أو الطلب.');
        pushLog({ ...base, ok: false, action: 'failed', status: 'error', message: errMessage });
      } finally {
        setIsSubmitting(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isArabic, pushLog],
  );

  // One code after another: a code that arrives while the previous one is confirmed waits its turn.
  const { enqueue, reset: resetQueue } = useScanQueue(processCode);

  const handleCode = useCallback(
    (raw: string) => {
      const code = cleanScanText(raw);
      if (code) enqueue(code);
    },
    [enqueue],
  );

  const camera = useBarcodeCamera({
    active: open,
    formats: ORDER_SCAN_FORMATS,
    onDetect: (hit) => handleCode(hit.text),
    isArabic,
  });

  useEffect(() => {
    if (!open) return;
    setLogs([]);
    logsRef.current = [];
    hasNewConfirmedRef.current = false;
    setManualCode('');
    resetQueue();
  }, [open, resetQueue]);

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualCode.trim()) return;
    handleCode(manualCode);
    setManualCode('');
  };

  const handleModalClose = () => {
    if (hasNewConfirmedRef.current) {
      onRefreshNeeded?.();
    }
    onClose();
  };

  // Stats (each code counted once)
  const successCount = logs.filter((l) => l.status === 'success').length;
  const warningCount = logs.filter((l) => l.status === 'warning').length;
  const errorCount = logs.filter((l) => l.status === 'error').length;

  return (
    <Modal
      open={open}
      onClose={handleModalClose}
      title={isArabic ? 'تأكيد واستلام المرتجع عبر المسح (QR Code)' : 'Confirm Return by Scan (QR Code)'}
      widthClass="max-w-2xl"
      footer={
        <div className="flex w-full items-center justify-between">
          <div className="flex items-center gap-2 text-xs text-text-faint">
            <span className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
              {t('Continuous scan active', 'وضع المسح المستمر نشط')}
            </span>
          </div>
          <Button variant="primary" onClick={handleModalClose}>
            {t('Done & Close', 'إنهاء وإغلاق')}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Helper info banner */}
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-3 text-xs text-emerald-900 dark:border-emerald-800/40 dark:bg-emerald-950/30 dark:text-emerald-200">
          <div className="flex items-start gap-2">
            <i className="fa-solid fa-circle-info mt-0.5 text-emerald-600 dark:text-emerald-400" aria-hidden />
            <div>
              <p className="font-semibold">
                {t(
                  'Point camera at the QR code or barcode on the shipping waybill',
                  'وجّه الكاميرا نحو QR Code أو الباركود الموجود على بوليصة شحن الطلب',
                )}
              </p>
              <p className="mt-0.5 text-text-muted">
                {t(
                  'Camera stays running so you can scan parcel after parcel rapidly without closing.',
                  'ستظل الكاميرا تعمل تلقائياً لمسح الطرود تباعاً وإعادتها فورياً للمستودع دون إغلاق النافذة.',
                )}
              </p>
            </div>
          </div>
        </div>

        <ScanCameraView
          camera={camera}
          isArabic={isArabic}
          overlay={
            isSubmitting ? (
              <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20 flex items-center gap-2 rounded-xl bg-black/70 px-3 py-2 text-xs font-semibold text-white backdrop-blur-sm">
                <i className="fa-solid fa-spinner fa-spin text-emerald-400" aria-hidden />
                {t('Processing return…', 'جاري التحقق والاستلام…')}
              </div>
            ) : null
          }
        />

        {/* Manual Barcode / Gun Scanner Input (stays usable while a return is processed) */}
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
                'Or enter code manually / use USB barcode scanner…',
                'أو أدخل الكود يدوياً / استخدم قارئ الباركود (Barcode Gun)…',
              )}
              className="w-full rounded-xl border border-border bg-surface px-9 py-2 text-sm text-text-body placeholder:text-text-faint focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
            />
          </div>
          <Button type="submit" variant="primary" disabled={!manualCode.trim()} className="shrink-0">
            {t('Confirm', 'تأكيد')}
          </Button>
        </form>

        {/* Session Stats Bar */}
        <div className="flex items-center justify-between rounded-xl border border-border bg-surface-raised px-4 py-2 text-xs">
          <span className="font-semibold text-text-body">
            {t('Current session activity:', 'سجل عمليات الجلسة الحالية:')}
          </span>
          <div className="flex items-center gap-3 font-medium">
            <span className="text-emerald-700 dark:text-emerald-400">
              ✓ {t('Success', 'ناجح')}: {successCount}
            </span>
            <span className="text-amber-700 dark:text-amber-400">
              ⚡ {t('Already done', 'مكتمل مسبقاً')}: {warningCount}
            </span>
            {errorCount > 0 && (
              <span className="text-rose-700 dark:text-rose-400">
                ✕ {t('Failed', 'فشل')}: {errorCount}
              </span>
            )}
          </div>
        </div>

        <ScanResultList
          isArabic={isArabic}
          emptyText={t(
            'No parcels scanned yet. Start scanning waybills to see instant results.',
            'لم يتم مسح أي طرد بعد. ابدأ بتوجيه الكاميرا نحو باركود بوليصة الشحن.',
          )}
          items={logs.map((item) => ({
            key: item.key,
            status: item.status === 'success' ? 'ok' : item.status,
            duplicate: item.duplicate,
            text: (
              <span className="flex flex-wrap items-center gap-2">
                <strong className="font-mono text-xs">{item.orderNumber || item.rawCode}</strong>
                {item.returnNumber ? <span className="text-[11px] opacity-70">({item.returnNumber})</span> : null}
                {item.clientName ? (
                  <span className="rounded bg-black/5 px-1 text-[10px] font-medium opacity-80 dark:bg-white/10">
                    {item.clientName}
                  </span>
                ) : null}
              </span>
            ),
            detail: (
              <span className="flex justify-between gap-3">
                <span dir="auto" className="min-w-0 break-words">
                  {item.message}
                </span>
                <span className="shrink-0 font-mono">{item.time}</span>
              </span>
            ),
          }))}
        />
      </div>
    </Modal>
  );
}

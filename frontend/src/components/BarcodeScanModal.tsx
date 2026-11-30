import { type ChangeEvent, useCallback, useEffect, useRef, useState } from 'react';

import { useBarcodeCamera } from '../hooks/useBarcodeCamera';
import { createBarcodeDetector } from '../lib/scanner/detector';
import { PRODUCT_LIVE_FORMATS, PRODUCT_PHOTO_FORMATS } from '../lib/scanner/formats';
import { Button } from './Button';
import { Modal } from './Modal';
import { ScanCameraView } from './scanner/ScanCameraView';

interface BarcodeScanModalProps {
  open: boolean;
  onClose: () => void;
  onScan: (text: string) => void;
  onCameraError?: (message: string) => void;
}

/** Decode a still photo (whole picture; the scene around the label is fine). */
async function readPhoto(file: File): Promise<string | null> {
  const detector = await createBarcodeDetector(PRODUCT_PHOTO_FORMATS);
  const source: ImageBitmapSource =
    typeof createImageBitmap === 'function' ? await createImageBitmap(file) : file;
  const hits = await detector.detect(source);
  return hits.find((h) => h.text.trim())?.text.trim() ?? null;
}

/**
 * M2-06: product barcode window. The live camera reads by itself (no "Scan now" tap, no box to fit
 * the code into); a still photo is still possible for labels that are hard to hold steady.
 */
export function BarcodeScanModal({ open, onClose, onScan, onCameraError }: BarcodeScanModalProps) {
  const isArabic =
    typeof document !== 'undefined' &&
    (document.documentElement.dir === 'rtl' || window.localStorage.getItem('wms-ui-language') === 'AR');
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const handledRef = useRef(false);
  const onScanRef = useRef(onScan);
  const onCloseRef = useRef(onClose);
  const onCameraErrorRef = useRef(onCameraError);
  onScanRef.current = onScan;
  onCloseRef.current = onClose;
  onCameraErrorRef.current = onCameraError;

  const [hint, setHint] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [liveMode, setLiveMode] = useState(false);
  const [done, setDone] = useState(false);

  /** One code per opening: the first read closes the window. */
  const finishSuccess = useCallback((text: string) => {
    if (handledRef.current) return;
    handledRef.current = true;
    setDone(true);
    const trimmed = text.trim();
    if (trimmed) onScanRef.current(trimmed);
    onCloseRef.current();
  }, []);

  const camera = useBarcodeCamera({
    active: open && liveMode,
    formats: PRODUCT_LIVE_FORMATS,
    detail: 'fine',
    onDetect: (hit) => finishSuccess(hit.text),
    paused: done,
    isArabic,
  });

  useEffect(() => {
    if (camera.status === 'error' && camera.error) onCameraErrorRef.current?.(camera.error);
  }, [camera.status, camera.error]);

  useEffect(() => {
    if (open) {
      handledRef.current = false;
      setDone(false);
      return;
    }
    setLiveMode(false);
    setHint(null);
    setBusy(false);
  }, [open]);

  const handleUserClose = useCallback(() => {
    setLiveMode(false);
    setHint(null);
    setBusy(false);
    onCloseRef.current();
  }, []);

  const onPhotoPicked = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !open) return;
    setBusy(true);
    setHint(null);
    try {
      const text = await readPhoto(file);
      if (text) {
        finishSuccess(text);
        return;
      }
      throw new Error('no code');
    } catch {
      setHint(
        t(
          'No barcode was read from this photo. Try again with better light, hold steadier, or move closer so the code is sharp.',
          'لم تتم قراءة باركود من هذه الصورة. حاول مجددا بإضاءة أفضل، وثبات أكثر، أو بالاقتراب ليصبح الرمز واضحا.',
        ),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={handleUserClose}
      title={t('Scan barcode', 'مسح الباركود')}
      widthClass="max-w-lg"
      footer={
        <Button type="button" variant="danger" onClick={handleUserClose} disabled={busy}>
          {t('Cancel', 'إلغاء')}
        </Button>
      }
    >
      <p className="mb-3 text-sm text-text-body">
        {t(
          'Open the live camera and point it at the barcode, about 20 cm away: it reads by itself. Or take a photo of the label (the scene around it is fine).',
          'افتح الكاميرا المباشرة ووجّهها نحو الباركود على بعد 20 سم تقريباً وستتم القراءة تلقائياً. أو التقط صورة للملصق (لا مشكلة في ظهور المشهد المحيط).',
        )}
      </p>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        onChange={onPhotoPicked}
        disabled={busy}
      />

      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={busy} onClick={() => fileInputRef.current?.click()}>
          {t('Take photo of barcode', 'التقط صورة للباركود')}
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={busy}
          onClick={() => {
            setHint(null);
            setLiveMode((v) => !v);
          }}
        >
          {liveMode ? t('Stop live camera', 'إيقاف الكاميرا المباشرة') : t('Use live camera', 'استخدام الكاميرا المباشرة')}
        </Button>
      </div>

      {liveMode ? (
        <div className="mt-4">
          <ScanCameraView camera={camera} isArabic={isArabic} guide="barcode" />
        </div>
      ) : null}

      {busy ? (
        <p className="mt-3 text-center text-sm text-text-body">{t('Reading image…', 'جاري قراءة الصورة…')}</p>
      ) : null}
      {hint ? <p className="mt-3 text-center text-sm text-status-danger-fg">{hint}</p> : null}
    </Modal>
  );
}

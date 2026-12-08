import { useCallback, useEffect, useRef, useState } from 'react';

import { useBarcodeCamera } from '../hooks/useBarcodeCamera';
import { PRODUCT_LIVE_FORMATS } from '../lib/scanner/formats';
import { Button } from './Button';
import { Modal } from './Modal';
import { ScanCameraView } from './scanner/ScanCameraView';

interface BarcodeScanModalProps {
  open: boolean;
  onClose: () => void;
  onScan: (text: string) => void;
  onCameraError?: (message: string) => void;
}

/**
 * M2-06: product barcode window. The live camera starts as soon as the window opens and reads by
 * itself (no "Scan now" tap, no box to fit the code into). Photo-only scanning was removed.
 */
export function BarcodeScanModal({ open, onClose, onScan, onCameraError }: BarcodeScanModalProps) {
  const isArabic =
    typeof document !== 'undefined' &&
    (document.documentElement.dir === 'rtl' || window.localStorage.getItem('wms-ui-language') === 'AR');
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const handledRef = useRef(false);
  const onScanRef = useRef(onScan);
  const onCloseRef = useRef(onClose);
  const onCameraErrorRef = useRef(onCameraError);
  onScanRef.current = onScan;
  onCloseRef.current = onClose;
  onCameraErrorRef.current = onCameraError;

  /** The user can stop the camera with the toggle; it starts again on every opening. */
  const [cameraOn, setCameraOn] = useState(true);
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
    active: open && cameraOn,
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
      setCameraOn(true);
    }
  }, [open]);

  const handleUserClose = useCallback(() => {
    setCameraOn(false);
    onCloseRef.current();
  }, []);

  return (
    <Modal
      open={open}
      onClose={handleUserClose}
      title={t('Scan barcode', 'مسح الباركود')}
      widthClass="max-w-lg"
      footer={
        <Button type="button" variant="danger" onClick={handleUserClose}>
          {t('Cancel', 'إلغاء')}
        </Button>
      }
    >
      <p className="mb-3 text-sm text-text-body">
        {t(
          'The live camera starts by itself. Point it at the barcode, about 20 cm away: it reads by itself.',
          'تبدأ الكاميرا المباشرة تلقائياً. وجّهها نحو الباركود على بعد 20 سم تقريباً وستتم القراءة تلقائياً.',
        )}
      </p>

      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" onClick={() => setCameraOn((v) => !v)}>
          {cameraOn ? t('Stop live camera', 'إيقاف الكاميرا المباشرة') : t('Use live camera', 'استخدام الكاميرا المباشرة')}
        </Button>
      </div>

      {open && cameraOn ? (
        <div className="mt-4">
          <ScanCameraView camera={camera} isArabic={isArabic} guide="barcode" />
        </div>
      ) : null}
    </Modal>
  );
}

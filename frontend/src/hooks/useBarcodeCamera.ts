import { useCallback, useEffect, useRef, useState } from 'react';

import { cameraConstraints, type CameraDetail, type Facing, focusAdvanced, torchSupported, zoomRange, type ZoomRange } from '../lib/scanner/camera';
import { createBarcodeDetector, type ScanDetector, type ScanHit } from '../lib/scanner/detector';
import type { ScanFormat } from '../lib/scanner/formats';
import { emptyScanState, holdBlock, steadyPick, type ScanState } from '../lib/scanner/scan-steady';
import { scanKey } from '../lib/scanner/scan-list';

/**
 * M2-06: one camera for every scan window.
 * - 1080p from the back camera with continuous focus, so a waybill reads from a normal distance.
 * - Reads the whole frame, as often as the decoder allows (no fixed low frame rate, no crop).
 * - The camera stays on between scans: it is never switched off and on for each code.
 * - A code held in front of the camera is reported once, not on every frame, and a waybill's two
 *   QRs count as one scan (see scan-hold.ts).
 * - Owner 2026-12-16: a code is reported only once it is held steady (scan-steady.ts), so a parcel
 *   the phone passes over is not recorded; while `paused` (a result screen is up) nothing is read,
 *   and the code just reported stays blocked until 1.5 s after the pause ends.
 */
export type CameraStatus = 'idle' | 'starting' | 'live' | 'error';

/** Pause between two reads when a frame had nothing; decoding itself sets the pace otherwise. */
const IDLE_TICK_MS = 40;

type Options = {
  active: boolean;
  formats: readonly ScanFormat[];
  onDetect: (hit: ScanHit) => void;
  /** 'fine' (4K) for thin product barcodes; waybill windows keep the default 1080p. */
  detail?: CameraDetail;
  /** Keep the preview but stop reading (e.g. while one-shot windows finish). */
  paused?: boolean;
  isArabic?: boolean;
};

function cameraErrorText(err: unknown, isArabic: boolean): string {
  const name = (err as { name?: string })?.name ?? '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return isArabic
      ? 'تم منع الوصول إلى الكاميرا. اسمح باستخدام الكاميرا لهذا الموقع من إعدادات المتصفح ثم اضغط إعادة المحاولة.'
      : 'Camera access was blocked. Allow the camera for this site in your browser settings, then tap Retry.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return isArabic ? 'لم يتم العثور على كاميرا في هذا الجهاز.' : 'No camera was found on this device.';
  }
  if (name === 'NotReadableError') {
    return isArabic
      ? 'الكاميرا مستخدمة من تطبيق آخر. أغلقه ثم اضغط إعادة المحاولة.'
      : 'The camera is in use by another app. Close it, then tap Retry.';
  }
  const msg = err instanceof Error ? err.message : '';
  return (
    msg ||
    (isArabic
      ? 'تعذر تشغيل الكاميرا. يرجى التأكد من صلاحيات المتصفح.'
      : 'Could not start the camera. Check browser permissions.')
  );
}

function insecureText(isArabic: boolean): string {
  return isArabic
    ? 'الكاميرا تعمل فقط على صفحة آمنة (https). ما زال بإمكانك كتابة الرمز أو استخدام قارئ الباركود.'
    : 'The camera only works on a secure (https) page. You can still type the code or use a barcode scanner.';
}

export function useBarcodeCamera({ active, formats, onDetect, detail = 'standard', paused = false, isArabic = false }: Options) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const onDetectRef = useRef(onDetect);
  const pausedRef = useRef(paused);
  onDetectRef.current = onDetect;
  pausedRef.current = paused;

  const [status, setStatus] = useState<CameraStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [facing, setFacing] = useState<Facing>('environment');
  const [attempt, setAttempt] = useState(0);
  const [torch, setTorch] = useState({ supported: false, on: false });
  const [zoom, setZoom] = useState<{ range: ZoomRange | null; value: number }>({ range: null, value: 1 });

  const formatsKey = formats.join(',');

  useEffect(() => {
    if (!active) {
      setStatus('idle');
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let detector: ScanDetector | null = null;
    let scan: ScanState = emptyScanState();

    const stopStream = () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      const v = videoRef.current;
      if (v) v.srcObject = null;
    };

    const tick = async () => {
      if (cancelled) return;
      const video = videoRef.current;
      let found = false;
      if (pausedRef.current) scan = holdBlock(scan, Date.now());
      if (detector && video && !pausedRef.current && video.readyState >= 2 && video.videoWidth > 0) {
        try {
          const hits = await detector.detect(video);
          if (cancelled) return;
          found = hits.length > 0;
          const picked = steadyPick(hits, scan, Date.now(), { width: video.videoWidth, height: video.videoHeight });
          scan = picked.state;
          if (picked.report) onDetectRef.current(picked.report);
        } catch {
          /* a frame the decoder could not take; try the next one */
        }
      }
      if (!cancelled) timer = setTimeout(() => void tick(), found ? 0 : IDLE_TICK_MS);
    };

    const start = async () => {
      setError(null);
      const md = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
      if (!md?.getUserMedia) {
        setStatus('error');
        setError(
          typeof window !== 'undefined' && window.isSecureContext === false
            ? insecureText(isArabic)
            : cameraErrorText({ name: 'NotFoundError' }, isArabic),
        );
        return;
      }
      setStatus('starting');
      try {
        const detectorPromise = createBarcodeDetector(formats);
        let stream: MediaStream;
        try {
          stream = await md.getUserMedia(cameraConstraints(facing, detail));
        } catch (err) {
          const name = (err as { name?: string })?.name;
          if (cancelled || facing !== 'environment' || (name !== 'NotFoundError' && name !== 'OverconstrainedError')) throw err;
          stream = await md.getUserMedia(cameraConstraints('user', detail)); // laptops without a back camera
        }
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const track = stream.getVideoTracks()[0];
        const caps = (track?.getCapabilities?.() ?? {}) as MediaTrackCapabilities;
        const advanced = focusAdvanced(caps);
        if (advanced.length) await track.applyConstraints({ advanced }).catch(() => undefined);
        setTorch({ supported: torchSupported(caps), on: false });
        const range = zoomRange(caps);
        setZoom({ range, value: range?.min ?? 1 });

        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          video.muted = true;
          video.setAttribute('playsinline', 'true');
          await video.play().catch(() => undefined);
        }
        detector = await detectorPromise;
        if (cancelled) return;
        setStatus('live');
        void tick();
      } catch (err) {
        if (cancelled) return;
        stopStream();
        setStatus('error');
        setError(cameraErrorText(err, isArabic));
      }
    };

    void start();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      stopStream();
    };
    // formatsKey stands for `formats`; isArabic only changes messages.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, facing, attempt, formatsKey, detail]);

  const flip = useCallback(() => setFacing((f) => (f === 'environment' ? 'user' : 'environment')), []);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  const toggleTorch = useCallback(() => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    setTorch((t) => {
      const on = !t.on;
      void track.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] }).catch(() => undefined);
      return { ...t, on };
    });
  }, []);

  const setZoomValue = useCallback((value: number) => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    setZoom((z) => ({ ...z, value }));
    void track.applyConstraints({ advanced: [{ zoom: value } as MediaTrackConstraintSet] }).catch(() => undefined);
  }, []);

  return {
    videoRef,
    status,
    error,
    facing,
    flip,
    retry,
    torch: { ...torch, toggle: toggleTorch },
    zoom: { ...zoom, set: setZoomValue },
  };
}

/**
 * Runs scans one after another, so a code that arrives while the previous one is still being
 * recorded waits instead of being dropped (hardware scanners type fast).
 */
export function useScanQueue(process: (code: string) => Promise<void>) {
  const processRef = useRef(process);
  processRef.current = process;
  const chainRef = useRef<Promise<void>>(Promise.resolve());
  const pendingRef = useRef(new Set<string>());

  const enqueue = useCallback((code: string) => {
    const key = scanKey(code);
    if (pendingRef.current.has(key)) return;
    pendingRef.current.add(key);
    chainRef.current = chainRef.current
      .then(() => processRef.current(code))
      .catch(() => undefined)
      .finally(() => pendingRef.current.delete(key));
  }, []);

  const reset = useCallback(() => {
    pendingRef.current.clear();
    chainRef.current = Promise.resolve();
  }, []);

  return { enqueue, reset };
}

import type { ReactNode } from 'react';

import { Button } from '../Button';
import type { useBarcodeCamera } from '../../hooks/useBarcodeCamera';
import { isArabicUi } from '../../lib/ui-text';

type Camera = ReturnType<typeof useBarcodeCamera>;

/**
 * M2-06: the live camera of every scan window. The corner guide shows where to aim: a lone code
 * anywhere in view is read, and when several are in view the one under the guide wins.
 */
export function ScanCameraView({
  camera,
  isArabic = isArabicUi(),
  overlay,
  guide = 'qr',
}: {
  camera: Camera;
  isArabic?: boolean;
  /** Shape of the aiming guide: square for waybill QR codes, wide and short for product barcodes. */
  guide?: 'qr' | 'barcode';
  /** Shown over the video (e.g. "Code detected — recording…"). */
  overlay?: ReactNode;
}) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const live = camera.status === 'live';

  return (
    <div className="relative overflow-hidden rounded-2xl border-2 border-brand-500/40 bg-black/90 shadow-inner">
      <video
        ref={camera.videoRef}
        muted
        playsInline
        autoPlay
        aria-label={t('Camera preview', 'معاينة الكاميرا')}
        className={`block h-[300px] w-full object-cover ${live ? '' : 'invisible'}`}
      />

      {live ? (
        <div
          className="pointer-events-none absolute inset-0 flex items-center justify-center"
          aria-hidden
          data-scan-guide={guide}
        >
          <div
            className={`relative rounded-xl ${
              guide === 'barcode' ? 'h-[34%] w-[84%] max-w-[380px]' : 'h-[62%] w-[62%] max-w-[260px]'
            }`}
          >
            <div className="absolute -left-0.5 -top-0.5 h-6 w-6 rounded-tl-xl border-l-4 border-t-4 border-brand-400" />
            <div className="absolute -right-0.5 -top-0.5 h-6 w-6 rounded-tr-xl border-r-4 border-t-4 border-brand-400" />
            <div className="absolute -bottom-0.5 -left-0.5 h-6 w-6 rounded-bl-xl border-b-4 border-l-4 border-brand-400" />
            <div className="absolute -bottom-0.5 -right-0.5 h-6 w-6 rounded-br-xl border-b-4 border-r-4 border-brand-400" />
          </div>
        </div>
      ) : null}

      {camera.status === 'starting' ? (
        <div className="absolute inset-0 flex items-center justify-center text-sm text-white/80">
          <i className="fa-solid fa-circle-notch fa-spin me-2" aria-hidden />
          {t('Starting camera…', 'جاري تشغيل الكاميرا…')}
        </div>
      ) : null}

      {camera.status === 'error' && camera.error ? (
        <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center text-rose-200">
          <i className="fa-solid fa-video-slash text-2xl" aria-hidden />
          <p className="max-w-xs text-xs leading-relaxed">{camera.error}</p>
          <Button size="sm" variant="secondary" className="text-xs" onClick={camera.retry}>
            {t('Retry camera', 'إعادة المحاولة')}
          </Button>
        </div>
      ) : null}

      <div className="absolute right-2 top-2 z-10 flex items-center gap-1.5">
        {camera.torch.supported ? (
          <button
            type="button"
            onClick={camera.torch.toggle}
            aria-pressed={camera.torch.on}
            title={t('Light', 'الإضاءة')}
            className={`rounded-lg p-2 backdrop-blur-md transition ${
              camera.torch.on ? 'bg-amber-400/90 text-black' : 'bg-black/60 text-white/90 hover:bg-black/80'
            }`}
          >
            <i className="fa-solid fa-bolt text-sm" aria-hidden />
          </button>
        ) : null}
        <button
          type="button"
          onClick={camera.flip}
          title={t('Flip camera', 'تبديل الكاميرا')}
          className="rounded-lg bg-black/60 p-2 text-white/90 backdrop-blur-md transition hover:bg-black/80 hover:text-white"
        >
          <i className="fa-solid fa-camera-rotate text-sm" aria-hidden />
        </button>
      </div>

      {live && camera.zoom.range ? (
        <label className="absolute inset-x-6 bottom-3 z-10 flex items-center gap-2 text-white/90">
          <i className="fa-solid fa-magnifying-glass-minus text-xs" aria-hidden />
          <input
            type="range"
            min={camera.zoom.range.min}
            max={camera.zoom.range.max}
            step={camera.zoom.range.step}
            value={camera.zoom.value}
            onChange={(e) => camera.zoom.set(Number(e.target.value))}
            aria-label={t('Zoom', 'التكبير')}
            className="h-1 flex-1 accent-brand-400"
          />
          <i className="fa-solid fa-magnifying-glass-plus text-xs" aria-hidden />
        </label>
      ) : null}

      {overlay}
    </div>
  );
}

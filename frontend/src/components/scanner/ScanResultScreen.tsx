import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { SCAN_PACE } from '../../lib/scanner/scan-pace';
import type { ScanTone } from '../../lib/scanner/scan-feedback';
import { isArabicUi } from '../../lib/ui-text';

export type ScanOutcome = {
  tone: ScanTone;
  /** What happened, in two or three words ("Added", "Already scanned", "Not added"). */
  headline: string;
  /** The order number, or the code as it was read. */
  code?: string;
  /** One sentence: the status change, or why it failed. */
  detail?: string;
};

export type ScanTally = { ok: number; warning: number; error: number };

/**
 * Owner 2026-12-16: on a phone the result of a scan was a small row nobody noticed. Each result now
 * takes the whole screen (a large card on desktop) in one solid colour: green when it worked, amber
 * when nothing changed, red when it failed. Green and amber close by themselves (a bar shows the time
 * left, a tap closes them early); red stays until "Scan next" is pressed, and that press only counts
 * after a short guard so a touch made while scanning cannot close it unseen. The scan windows stop the
 * camera while this is shown (see scan-pace.ts).
 */
const TONE: Record<ScanTone, { panel: string; badge: string; icon: string; track: string; bar: string; chip: string }> = {
  ok: {
    panel: 'bg-emerald-600 text-white',
    badge: 'bg-white/15 ring-white/30',
    icon: 'fa-check',
    track: 'bg-white/25',
    bar: 'bg-white',
    chip: 'bg-black/15',
  },
  warning: {
    panel: 'bg-amber-400 text-amber-950',
    badge: 'bg-amber-950/10 ring-amber-950/20',
    icon: 'fa-exclamation',
    track: 'bg-amber-950/15',
    bar: 'bg-amber-950/70',
    chip: 'bg-amber-950/10',
  },
  error: {
    panel: 'bg-rose-600 text-white',
    badge: 'bg-white/15 ring-white/30',
    icon: 'fa-xmark',
    track: 'bg-white/25',
    bar: 'bg-white',
    chip: 'bg-black/15',
  },
};

export function ScanResultScreen({
  outcome,
  onDone,
  counts,
  isArabic = isArabicUi(),
}: {
  outcome: ScanOutcome | null;
  onDone: () => void;
  counts?: ScanTally;
  isArabic?: boolean;
}) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const [armed, setArmed] = useState(false);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  /** A new outcome object restarts the timers (and the entry motion), even with the same tone. */
  const [shownAt, setShownAt] = useState(0);

  useEffect(() => {
    if (!outcome) return;
    setShownAt((n) => n + 1);
    setArmed(false);
    if (outcome.tone === 'error') {
      const guard = setTimeout(() => setArmed(true), SCAN_PACE.errorTapGuardMs);
      return () => clearTimeout(guard);
    }
    const close = setTimeout(() => onDoneRef.current(), SCAN_PACE.showMs[outcome.tone]);
    return () => clearTimeout(close);
  }, [outcome]);

  useEffect(() => {
    if (armed) buttonRef.current?.focus();
  }, [armed]);

  const dismiss = useCallback(() => {
    if (!outcome) return;
    if (outcome.tone === 'error' && !armed) return;
    onDoneRef.current();
  }, [outcome, armed]);

  useEffect(() => {
    if (!outcome) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === 'Escape' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        dismiss();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [outcome, dismiss]);

  if (!outcome || typeof document === 'undefined') return null;
  const tone = TONE[outcome.tone];
  // "OMS-1 is not out for delivery." under an OMS-1 chip: say the reason only.
  const lead = outcome.code ? `${outcome.code} ` : null;
  const reason = lead && outcome.detail?.startsWith(lead) ? outcome.detail.slice(lead.length) : outcome.detail;
  const detail = reason ? reason.charAt(0).toLocaleUpperCase() + reason.slice(1) : reason;
  const isError = outcome.tone === 'error';
  const auto = outcome.tone === 'error' ? 0 : SCAN_PACE.showMs[outcome.tone];

  return createPortal(
    <div
      data-testid="scan-result-screen"
      data-tone={outcome.tone}
      dir={isArabic ? 'rtl' : 'ltr'}
      onClick={isError ? undefined : dismiss}
      // Above the scan window itself: the admin app lifts every portaled dialog to --z-max (styles.css),
      // and this result has to cover that dialog.
      style={{ zIndex: 'calc(var(--z-max, 100) + 10)' }}
      className="fixed inset-0 flex md:items-center md:justify-center md:bg-black/55 md:p-6"
    >
      <div
        key={shownAt}
        role={isError ? 'alertdialog' : 'status'}
        aria-live={isError ? 'assertive' : 'polite'}
        aria-modal={isError ? true : undefined}
        aria-labelledby="scan-result-headline"
        aria-describedby={detail ? 'scan-result-detail' : undefined}
        style={{ animation: 'modalEnter 160ms cubic-bezier(0.23, 1, 0.32, 1)' }}
        className={`relative flex h-full w-full select-none flex-col overflow-hidden md:h-auto md:min-h-[460px] md:max-w-md md:rounded-3xl md:shadow-2xl ${tone.panel}`}
      >
        {counts ? (
          <div
            data-testid="scan-result-tally"
            className="flex items-center justify-center gap-2 px-5 pt-[max(1rem,env(safe-area-inset-top))] text-sm font-medium tabular-nums md:pt-5"
          >
            <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 ${tone.chip}`}>
              <i className="fa-solid fa-check text-xs" aria-hidden />
              {counts.ok}
              <span className="sr-only">{t('done', 'تم')}</span>
            </span>
            <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 ${tone.chip}`}>
              <i className="fa-solid fa-exclamation text-xs" aria-hidden />
              {counts.warning}
              <span className="sr-only">{t('no change', 'بدون تغيير')}</span>
            </span>
            <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 ${tone.chip}`}>
              <i className="fa-solid fa-xmark text-xs" aria-hidden />
              {counts.error}
              <span className="sr-only">{t('problems', 'مشاكل')}</span>
            </span>
          </div>
        ) : null}

        <div className="flex flex-1 flex-col items-center justify-center px-7 py-8 text-center">
          <div className={`grid h-24 w-24 place-items-center rounded-full ring-1 ${tone.badge}`}>
            <i data-result-icon className={`fa-solid ${tone.icon} text-5xl`} aria-hidden />
          </div>
          <h2 id="scan-result-headline" className="mt-6 text-[28px] font-semibold leading-tight tracking-tight">
            {outcome.headline}
          </h2>
          {outcome.code ? (
            <p
              dir="ltr"
              className={`mt-4 max-w-full break-all rounded-xl px-3.5 py-1.5 font-mono text-xl font-semibold ${tone.chip}`}
            >
              {outcome.code}
            </p>
          ) : null}
          {detail ? (
            <p id="scan-result-detail" className="mt-4 max-w-sm break-words text-base leading-relaxed opacity-90">
              {detail}
            </p>
          ) : null}
        </div>

        <div className="px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] md:pb-6">
          {isError ? (
            <>
              <p className="mb-3 text-center text-sm opacity-90">
                {t('Put this parcel aside, then tap Scan next.', 'ضع هذا الطرد جانباً، ثم اضغط «مسح التالي».')}
              </p>
              <button
                ref={buttonRef}
                type="button"
                onClick={dismiss}
                aria-disabled={!armed}
                className={`h-14 w-full rounded-2xl bg-white text-lg font-semibold text-rose-700 shadow-sm transition-[transform,opacity] duration-150 active:scale-[0.97] ${
                  armed ? 'opacity-100' : 'opacity-60'
                }`}
              >
                {t('Scan next', 'مسح التالي')}
              </button>
            </>
          ) : (
            <>
              {/* Client 2026-12-16: keeps "tap to continue" (a tap closes early); the screen still closes
                  by itself at the short times, which the bar shows. */}
              <p className="mb-3 text-center text-sm opacity-80">{t('Tap to continue', 'اضغط للمتابعة')}</p>
              <div data-countdown className={`h-1 overflow-hidden rounded-full ${tone.track}`} aria-hidden>
                <div
                  key={shownAt}
                  className={`h-full rounded-full ${tone.bar}`}
                  style={{
                    transformOrigin: isArabic ? 'right' : 'left',
                    animation: `scanCountdown ${auto}ms linear forwards`,
                  }}
                />
              </div>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

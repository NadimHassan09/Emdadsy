/**
 * MaintenanceBanner — the update strip under the top bar of every signed-in page.
 *
 * Driven only by /maintenance.json, which the release commands write (see lib/maintenance-notice.ts);
 * it renders nothing while there is no update.
 *
 * Design: an extension of the top bar (same surface and border), one line of text, and a thin line on
 * its bottom edge that runs down as the time to closing runs out. Colour is spent only on the state:
 * the dot, the countdown digits and that line.
 *
 *   scheduled  amber   "Update in 09:41" + closing time + minutes closed
 *   closing    red     last minute: "Save your work now" (the dot pulses, unless reduced motion)
 *   closed     grey    update in progress. A page that was open when the site closed reloads at once and
 *                       gets the update screen (owner 2026-12-16); only a page opened through the private
 *                       review link stays and shows this.
 *   finished   green   the site is back: the page reloads itself to the new version as soon as it is safe
 *                       (owner 2026-12-16: nobody has to press anything; see lib/auto-reload.ts)
 *
 * Screen readers: role="status" (polite). The ticking clock is hidden from them; they hear the minutes
 * left, which change once a minute.
 */
import { useEffect, useRef, type ReactNode } from 'react';

import {
  formatCountdown,
  maintenancePhase,
  useMaintenanceNotice,
} from '../lib/maintenance-notice';
import { autoReloadSpent, recordAutoReload, useAutoReload } from '../lib/auto-reload';
import { Button } from './Button';
import { cn } from './cn';

interface MaintenanceBannerProps {
  isArabic: boolean;
  /** Where the notice is served. Default: /maintenance.json on the same host. */
  url?: string;
  /** Reloads the page after the update (automatically when safe, or by "Reload now"). Default: reload. */
  onReload?: () => void;
  className?: string;
}

type Tone = 'warning' | 'danger' | 'neutral' | 'success';

const DOT: Record<Tone, string> = {
  warning: 'bg-status-warning-fg',
  danger: 'bg-status-danger-fg',
  neutral: 'bg-text-muted',
  success: 'bg-status-success-fg',
};
const DIGITS: Record<'warning' | 'danger', string> = {
  warning: 'text-status-warning-fg',
  danger: 'text-status-danger-fg',
};
const LINE: Record<'warning' | 'danger', string> = {
  warning: 'bg-status-warning-fg',
  danger: 'bg-status-danger-fg',
};

function minutesEn(n: number): string {
  return `${n} ${n === 1 ? 'minute' : 'minutes'}`;
}

function minutesAr(n: number): string {
  if (n === 1) return 'دقيقة واحدة';
  if (n === 2) return 'دقيقتين';
  if (n >= 3 && n <= 10) return `${n} دقائق`;
  return `${n} دقيقة`;
}

function closingTime(ms: number, isArabic: boolean): string {
  return new Intl.DateTimeFormat(isArabic ? 'ar-u-nu-latn' : 'en', {
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(ms));
}

function Countdown({ seconds, tone }: { seconds: number; tone: 'warning' | 'danger' }) {
  return (
    <span data-countdown aria-hidden="true" dir="ltr" className={cn('inline-block tabular-nums', DIGITS[tone])}>
      {formatCountdown(seconds)}
    </span>
  );
}

export function MaintenanceBanner({ isArabic, url, onReload, className }: MaintenanceBannerProps) {
  const { notice, finished, closedWhileOpen, serverNow, dismissFinished } = useMaintenanceNotice(url);
  const reload = onReload ?? (() => window.location.reload());
  const autoReload = useAutoReload(finished, 'maintenance-finished', reload);

  // Owner 2026-12-16: the moment the site closes, an open page goes to the update screen ("the system is
  // being updated, please wait", served by Nginx; it comes back by itself when the update ends) instead of
  // letting the person keep working while every save fails. Once per update (no loop).
  useEffect(() => {
    if (!closedWhileOpen || autoReloadSpent('maintenance-closed', Date.now())) return;
    recordAutoReload('maintenance-closed', Date.now());
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closedWhileOpen]);
  const { phase, secondsLeft } = maintenancePhase(notice, serverNow);
  const ar = isArabic;

  // The line under the strip shows the share of the countdown still left, measured from when this
  // page first saw this countdown (the notice does not say when it was announced).
  const span = useRef<{ startsAt: number; total: number } | null>(null);
  if (notice.state === 'scheduled') {
    if (!span.current || span.current.startsAt !== notice.startsAt) {
      span.current = { startsAt: notice.startsAt, total: Math.max(secondsLeft, 1) };
    } else if (secondsLeft > span.current.total) {
      span.current.total = secondsLeft;
    }
  }
  const remaining = span.current ? Math.min(1, secondsLeft / span.current.total) : 0;

  let tone: Tone;
  let title: ReactNode;
  let detail: ReactNode;
  let trailing: ReactNode = null;
  let line: 'warning' | 'danger' | null = null;

  if (phase === 'scheduled' && notice.state === 'scheduled') {
    const mins = Math.ceil(secondsLeft / 60);
    tone = 'warning';
    line = 'warning';
    title = (
      <>
        {ar ? 'تحديث بعد' : 'Update in'} <Countdown seconds={secondsLeft} tone="warning" />
        <span className="sr-only">
          {ar ? ` الوقت المتبقي نحو ${minutesAr(mins)}` : ` about ${minutesEn(mins)} left`}
        </span>
      </>
    );
    const at = closingTime(notice.startsAt, ar);
    const n = notice.expectedMinutes;
    detail = ar
      ? `يُغلق الموقع الساعة ${at} لمدة ${minutesAr(n)} تقريباً. احفظ عملك قبل ذلك.`
      : `The site closes at ${at} for about ${minutesEn(n)}. Save your work before then.`;
  } else if (phase === 'closing' && notice.state === 'scheduled') {
    const n = notice.expectedMinutes;
    tone = 'danger';
    line = 'danger';
    title =
      secondsLeft > 0 ? (
        <>
          {ar ? 'يُغلق للتحديث بعد' : 'Closing for the update in'}{' '}
          <Countdown seconds={secondsLeft} tone="danger" />
          <span className="sr-only">{ar ? ' أقل من دقيقة' : ' less than a minute left'}</span>
        </>
      ) : ar ? (
        'بدأ التحديث'
      ) : (
        'The update is starting'
      );
    detail = ar
      ? `احفظ عملك الآن. سيعود الموقع بعد ${minutesAr(n)} تقريباً.`
      : `Save your work now. The site will be back in about ${minutesEn(n)}.`;
  } else if (phase === 'closed') {
    tone = 'neutral';
    title = ar ? 'التحديث قيد التنفيذ' : 'Update in progress';
    detail = ar
      ? 'الحفظ متوقف حتى ينتهي التحديث. إن كنت تراجع التحديث عبر الرابط الخاص، فقد يُلغى ما تحفظه الآن.'
      : 'Saving is paused until the update finishes. If you are checking it through the private link, what you save now may be undone.';
  } else if (finished) {
    tone = 'success';
    title = ar ? 'عاد الموقع' : 'The site is back';
    detail =
      autoReload === 'spent'
        ? ar ? 'أعد تحميل الصفحة لتعمل بالنسخة الحالية.' : 'Reload the page so it runs the current version.'
        : ar
          ? 'يتم تحديث الصفحة إلى النسخة الجديدة تلقائياً، بعد أن تنتهي مما تكتبه.'
          : 'This page updates itself to the new version, as soon as you finish what you are typing.';
    trailing = (
      <div className="flex items-center gap-1 ms-auto">
        {autoReload === 'spent' && (
          <Button size="sm" variant="secondary" onClick={reload}>
            {ar ? 'إعادة التحميل الآن' : 'Reload now'}
          </Button>
        )}
        <button
          type="button"
          onClick={dismissFinished}
          aria-label={ar ? 'إخفاء' : 'Dismiss'}
          className={cn(
            'flex h-7 w-7 items-center justify-center rounded-md text-text-muted',
            'hover:bg-surface-hover hover:text-text-body transition-colors duration-fast',
            'focus-visible:outline-none focus-visible:shadow-focus',
          )}
        >
          <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
            <path d="M3 3l10 10M13 3L3 13" />
          </svg>
        </button>
      </div>
    );
  } else {
    // The live region stays in the page, empty, so screen readers announce the banner when it appears.
    return <div role="status" aria-live="polite" className={className} />;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      data-maintenance={phase === 'none' ? 'finished' : phase}
      className={cn('relative shrink-0', className)}
      style={{ backgroundColor: 'var(--topbar-bg)', borderBottom: '1px solid var(--topbar-border)' }}
    >
      <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-0.5 px-4 py-2 text-sm sm:px-6">
        <span
          aria-hidden="true"
          className={cn(
            'h-2 w-2 shrink-0 rounded-full',
            DOT[tone],
            tone === 'danger' && 'animate-pulse motion-reduce:animate-none',
          )}
        />
        <p className="font-semibold text-text-strong">{title}</p>
        <p className="min-w-0 basis-full ps-5 text-text-muted sm:basis-auto sm:ps-0">{detail}</p>
        {trailing}
      </div>
      {line && (
        <div aria-hidden="true" className="absolute inset-x-0 -bottom-px h-0.5">
          <div
            className={cn('h-full transition-[width] duration-1000 ease-linear motion-reduce:transition-none', LINE[line])}
            style={{ width: `${(remaining * 100).toFixed(2)}%` }}
          />
        </div>
      )}
    </div>
  );
}

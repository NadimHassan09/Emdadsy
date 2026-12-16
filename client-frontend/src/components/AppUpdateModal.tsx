import { RefreshCw } from 'lucide-react';
import { useAutoReload } from '@ds';
import { useUpdateDetector } from '../hooks/useUpdateDetector';

/**
 * A new version was deployed (/version.json changed, or a page chunk of the old build is gone).
 * Owner 2026-12-16: nobody has to press anything. The page reloads to the new version by itself as soon
 * as it is safe (at once in a background tab; otherwise when nobody is typing and no form dialog is open,
 * see shared/design-system-next/lib/auto-reload.ts). Until then a small note says so, without blocking
 * the screen. The button appears only if this page already reloaded for this version and is still old.
 */
export function AppUpdateModal() {
  const { hasUpdate, latestBuildId, refreshApp } = useUpdateDetector();
  const state = useAutoReload(hasUpdate, `version:${latestBuildId ?? 'unknown'}`, refreshApp);

  if (!hasUpdate) {
    return null;
  }

  const ar = typeof document !== 'undefined' && document.documentElement.dir === 'rtl';
  const spent = state === 'spent';
  const text = spent
    ? ar ? 'يتوفر إصدار جديد. أعد تحميل الصفحة لتعمل به.' : 'A new version is available. Reload the page to use it.'
    : ar ? 'يتوفر إصدار جديد. ستُحدَّث الصفحة تلقائياً بعد أن تنتهي مما تكتبه.' : 'A new version is available. This page updates itself as soon as you finish what you are typing.';

  return (
    <div
      role="status"
      aria-live="polite"
      data-auto-reload
      data-testid="app-update-note"
      className="pointer-events-none fixed inset-x-0 bottom-4 z-[9999] flex justify-center px-4"
    >
      <div className="pointer-events-auto flex max-w-md items-center gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-2.5 text-sm text-slate-700 shadow-lg dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
        <RefreshCw aria-hidden="true" className={`h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400 ${spent ? '' : 'animate-spin motion-reduce:animate-none'}`} />
        <span>{text}</span>
        {spent && (
          <button
            type="button"
            onClick={refreshApp}
            className="shrink-0 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            {ar ? 'إعادة التحميل' : 'Reload'}
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Smooth switches (design system "Motion"): theme and language change with one cross-fade of the whole
 * page and never show a loading screen. Uses the View Transitions API; where it is missing, colours tween
 * for that one switch only (`ed-switching` on <html>, removed after 320ms). Reduced motion: instant.
 */
import { flushSync } from 'react-dom';

type ViewTransitionLike = { ready?: Promise<unknown>; finished?: Promise<unknown>; updateCallbackDone?: Promise<unknown> };
type ViewTransitionDoc = Document & { startViewTransition?: (cb: () => void) => ViewTransitionLike | undefined };

function reducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

const ignore = () => undefined;

/** Runs `apply` (state changes included) so the page cross-fades from the old look to the new one. */
export function smoothSwitch(apply: () => void): void {
  if (typeof document === 'undefined' || reducedMotion()) {
    apply();
    return;
  }
  const doc = document as ViewTransitionDoc;
  // A hidden tab aborts the animation (the change itself still applies); swallow that rejection.
  if (typeof doc.startViewTransition === 'function' && document.visibilityState !== 'hidden') {
    const t = doc.startViewTransition(() => flushSync(apply));
    t?.ready?.catch(ignore);
    t?.finished?.catch(ignore);
    t?.updateCallbackDone?.catch(ignore);
    return;
  }
  const root = document.documentElement;
  root.classList.add('ed-switching');
  flushSync(apply);
  window.setTimeout(() => root.classList.remove('ed-switching'), 320);
}

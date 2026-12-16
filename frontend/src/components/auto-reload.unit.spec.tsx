// @vitest-environment jsdom
/**
 * Owner 2026-12-16: after a release an open page moves to the new version by itself — nobody presses a
 * button — but never while someone is typing or has a form dialog open, and never in a loop.
 * shared/design-system-next/lib/auto-reload.ts, used by the update banner and the new-version note.
 */
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  AUTO_RELOAD_GUARD_MS,
  AUTO_RELOAD_IDLE_MS,
  autoReloadSpent,
  pageIsBusy,
  recordAutoReload,
  safeToReload,
  useAutoReload,
} from '@ds';

let hidden = false;
beforeEach(() => {
  hidden = false;
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
  sessionStorage.clear();
  document.body.innerHTML = '';
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('when a reload is safe', () => {
  it('AR1 a background tab reloads at once', () => {
    hidden = true;
    expect(safeToReload(document, Date.now(), Date.now())).toBe(true);
  });

  it('AR2 a visible tab waits until nobody has typed or clicked for the idle time', () => {
    const now = Date.now();
    expect(safeToReload(document, now - AUTO_RELOAD_IDLE_MS + 500, now)).toBe(false);
    expect(safeToReload(document, now - AUTO_RELOAD_IDLE_MS, now)).toBe(true);
  });

  it('AR3 never while a text field has the focus or a form dialog is open', () => {
    const old = Date.now() - 60_000;
    document.body.innerHTML = '<input id="t" type="text"><input id="c" type="checkbox"><textarea id="a"></textarea>';
    (document.getElementById('t') as HTMLInputElement).focus();
    expect(pageIsBusy()).toBe(true);
    expect(safeToReload(document, old, Date.now())).toBe(false);
    (document.getElementById('a') as HTMLTextAreaElement).focus();
    expect(pageIsBusy()).toBe(true);
    (document.getElementById('c') as HTMLInputElement).focus(); // a checkbox is not typing
    expect(pageIsBusy()).toBe(false);
    document.body.insertAdjacentHTML('beforeend', '<div role="dialog" aria-modal="true">bulk shipping form</div>');
    expect(pageIsBusy()).toBe(true);
  });

  it('AR4 our own update note does not count as a form dialog', () => {
    document.body.innerHTML = '<div role="dialog" aria-modal="true" data-auto-reload>update</div>';
    expect(pageIsBusy()).toBe(false);
  });
});

describe('never a loop', () => {
  it('AR5 one automatic reload per reason within the guard time, then it is spent', () => {
    const now = Date.now();
    expect(autoReloadSpent('version:b2', now)).toBe(false);
    recordAutoReload('version:b2', now);
    expect(autoReloadSpent('version:b2', now + 1_000)).toBe(true);
    expect(autoReloadSpent('version:b3', now + 1_000)).toBe(false); // a newer build may reload again
    expect(autoReloadSpent('version:b2', now + AUTO_RELOAD_GUARD_MS + 1)).toBe(false);
  });
});

function Probe({ active, reload }: { active: boolean; reload: () => void }) {
  const state = useAutoReload(active, 'test-reason', reload);
  return <p data-testid="state">{state}</p>;
}

describe('the hook', () => {
  it('AR6 does nothing while not active', async () => {
    const reload = vi.fn();
    hidden = true;
    render(<Probe active={false} reload={reload} />);
    expect(screen.getByTestId('state')).toHaveTextContent('off');
    await new Promise((r) => setTimeout(r, 1_200));
    expect(reload).not.toHaveBeenCalled();
  });

  it('AR7 a background tab reloads as soon as it becomes active', async () => {
    const reload = vi.fn();
    hidden = true;
    render(<Probe active reload={reload} />);
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  it('AR8 waits while someone types, reloads once they stop', async () => {
    const reload = vi.fn();
    document.body.insertAdjacentHTML('beforeend', '<input id="field" type="text">');
    const field = document.getElementById('field') as HTMLInputElement;
    field.focus();
    render(<Probe active reload={reload} />);
    expect(screen.getByTestId('state')).toHaveTextContent('waiting');
    const start = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(start + AUTO_RELOAD_IDLE_MS + 1_000);
    await new Promise((r) => setTimeout(r, 1_300));
    expect(reload).not.toHaveBeenCalled(); // still in the text field
    act(() => field.blur());
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1), { timeout: 2_500 });
  });

  it('AR9 the tab going to the background reloads it right away', async () => {
    const reload = vi.fn();
    render(<Probe active reload={reload} />);
    expect(reload).not.toHaveBeenCalled(); // visible and just activated: gives the idle time
    hidden = true;
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('AR10 already reloaded for this reason: shows "spent" and does not reload again', async () => {
    recordAutoReload('test-reason', Date.now());
    const reload = vi.fn();
    hidden = true;
    render(<Probe active reload={reload} />);
    expect(screen.getByTestId('state')).toHaveTextContent('spent');
    await new Promise((r) => setTimeout(r, 1_200));
    expect(reload).not.toHaveBeenCalled();
  });
});

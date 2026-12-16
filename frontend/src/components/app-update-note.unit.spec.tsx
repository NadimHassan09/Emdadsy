// @vitest-environment jsdom
/**
 * Owner 2026-12-16: a new version no longer blocks the screen with a "Refresh" dialog. A small note says
 * the page updates itself, and it does, once nobody is typing; the button appears only if it already
 * reloaded for this version and is still old.
 */
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const reload = vi.fn();
vi.mock('../hooks/useUpdateDetector', async (importOriginal) => {
  const real = await importOriginal<typeof import('../hooks/useUpdateDetector')>();
  return {
    ...real,
    useUpdateDetector: () => ({ ...real.useUpdateDetector(), refreshApp: reload }),
  };
});

import { AppUpdateModal } from './AppUpdateModal';
import { triggerAppUpdate } from '../hooks/useUpdateDetector';

beforeEach(() => {
  reload.mockClear();
  sessionStorage.clear();
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
  document.documentElement.dir = 'ltr';
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('new version note', () => {
  it('AU1 nothing while the version is current', () => {
    render(<AppUpdateModal />);
    expect(screen.queryByTestId('app-update-note')).toBeNull();
  });

  it('AU2 a new version: a note that does not block the screen, no button, and it reloads by itself', async () => {
    render(<AppUpdateModal />);
    act(() => triggerAppUpdate());
    const note = await screen.findByTestId('app-update-note');
    expect(note).toHaveTextContent('This page updates itself');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    const start = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(start + 6_000);
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1), { timeout: 2_500 });
  });

  it('AU3 in Arabic', async () => {
    document.documentElement.dir = 'rtl';
    render(<AppUpdateModal />);
    act(() => triggerAppUpdate());
    expect(await screen.findByTestId('app-update-note')).toHaveTextContent('ستُحدَّث الصفحة تلقائياً');
  });

  it('AU4 already reloaded for this version and still old: the Reload button instead of another reload', async () => {
    sessionStorage.setItem('emdad:auto-reload', JSON.stringify({ 'version:unknown': Date.now() }));
    render(<AppUpdateModal />);
    act(() => triggerAppUpdate());
    await screen.findByTestId('app-update-note');
    act(() => screen.getByRole('button', { name: 'Reload' }).click());
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

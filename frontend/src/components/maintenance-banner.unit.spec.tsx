// @vitest-environment jsdom
/**
 * The update banner: the release commands (ops/server, emdad-prod publish / emdad-staging maintenance)
 * write /maintenance.json, and every signed-in page shows what it says. Nobody switches it on in the app.
 *
 *   scheduled  countdown to the moment the site closes, the local closing time, minutes closed
 *   closing    last minute: the same countdown, louder
 *   closed     update in progress (seen by the person checking it through the private link, or by a page
 *              left open: its saves fail until the update ends)
 *   finished   the notice went back to none after this page saw an update: reload for the new version
 *
 * The JSON strings below are exactly what the scripts write (pinned by ops/server/tests/notice.test.sh).
 */
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  MaintenanceBanner,
  formatCountdown,
  maintenancePhase,
  parseMaintenanceNotice,
} from '@ds';

const SCRIPT_SCHEDULED = '{"state":"scheduled","startsAt":"2026-12-06T12:30:00Z","expectedMinutes":15}';
const SCRIPT_NONE = '{"state":"none"}';
const SCRIPT_CLOSED = '{"state":"closed"}';
const AT = Date.parse('2026-12-06T12:30:00Z');

describe('reading the notice the scripts write', () => {
  it('M1 reads none, scheduled and closed', () => {
    expect(parseMaintenanceNotice(SCRIPT_NONE)).toEqual({ state: 'none' });
    expect(parseMaintenanceNotice(SCRIPT_CLOSED)).toEqual({ state: 'closed' });
    expect(parseMaintenanceNotice(SCRIPT_SCHEDULED)).toEqual({ state: 'scheduled', startsAt: AT, expectedMinutes: 15 });
  });

  it('M2 anything else means no update: no file (the dev server answers with the app page), bad JSON, bad dates', () => {
    expect(parseMaintenanceNotice('<!doctype html><html></html>')).toEqual({ state: 'none' });
    expect(parseMaintenanceNotice('')).toEqual({ state: 'none' });
    expect(parseMaintenanceNotice('{"state":"scheduled","startsAt":"soon","expectedMinutes":15}')).toEqual({ state: 'none' });
    expect(parseMaintenanceNotice('{"state":"party"}')).toEqual({ state: 'none' });
  });
});

describe('the countdown', () => {
  it('M3 counts down to the closing time and gets louder in the last minute', () => {
    const n = parseMaintenanceNotice(SCRIPT_SCHEDULED);
    expect(maintenancePhase(n, AT - 10 * 60_000)).toEqual({ phase: 'scheduled', secondsLeft: 600 });
    expect(maintenancePhase(n, AT - 60_000)).toEqual({ phase: 'closing', secondsLeft: 60 });
    expect(maintenancePhase(n, AT - 400)).toEqual({ phase: 'closing', secondsLeft: 1 });
    expect(maintenancePhase(n, AT + 5_000)).toEqual({ phase: 'closing', secondsLeft: 0 });
    expect(maintenancePhase({ state: 'closed' }, AT)).toEqual({ phase: 'closed', secondsLeft: 0 });
    expect(maintenancePhase({ state: 'none' }, AT)).toEqual({ phase: 'none', secondsLeft: 0 });
    // A countdown left behind long ago (a reboot, a killed command) shows nothing: 2 × 15 min = 30 min.
    expect(maintenancePhase(n, AT + 29 * 60_000).phase).toBe('closing');
    expect(maintenancePhase(n, AT + 31 * 60_000)).toEqual({ phase: 'none', secondsLeft: 0 });
  });

  it('M4 shows the time left as a clock', () => {
    expect(formatCountdown(600)).toBe('10:00');
    expect(formatCountdown(581)).toBe('09:41');
    expect(formatCountdown(5)).toBe('00:05');
    expect(formatCountdown(0)).toBe('00:00');
    expect(formatCountdown(3 * 3600 + 5 * 60 + 9)).toBe('3:05:09');
  });
});

// ── The banner on a page ─────────────────────────────────────────────────────────────────────────
let served: string[] = [];
let serverNow = AT - 10 * 60_000;
const fetchMock = vi.fn(async (url: string) => {
  const body = served.length > 1 ? served.shift()! : served[0];
  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'application/json', Date: new Date(serverNow).toUTCString() },
  }) as Response & { url: string };
});

beforeEach(() => {
  served = [SCRIPT_NONE];
  serverNow = AT - 10 * 60_000;
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the banner', () => {
  it('M5 shows nothing while there is no update', async () => {
    render(<MaintenanceBanner isArabic={false} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/maintenance.json', expect.objectContaining({ cache: 'no-store' })));
    // Only the empty live region is there (so screen readers announce the banner when it appears).
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('M6 a scheduled update: countdown by the server clock (not the computer clock), closing time, minutes closed', async () => {
    served = [SCRIPT_SCHEDULED];
    // The computer clock is 2 hours wrong; the countdown must still read ten minutes.
    vi.spyOn(Date, 'now').mockReturnValue(AT - 10 * 60_000 + 2 * 3600_000);
    render(<MaintenanceBanner isArabic={false} />);
    const banner = await screen.findByRole('status');
    expect(banner).toHaveTextContent(/Update in (10:00|09:59)/);
    expect(banner).toHaveTextContent(/closes at .+ for about 15 minutes/);
    expect(banner).toHaveTextContent('Save your work before then.');
    vi.restoreAllMocks();
  });

  it('M7 the same banner in Arabic', async () => {
    served = [SCRIPT_SCHEDULED];
    render(<MaintenanceBanner isArabic />);
    const banner = await screen.findByRole('status');
    expect(banner).toHaveTextContent(/تحديث بعد (10:00|09:59)/);
    expect(banner).toHaveTextContent('15 دقيقة تقريباً');
    expect(banner).toHaveTextContent('احفظ عملك قبل ذلك.');
  });

  it('M8 the last minute says to save now', async () => {
    served = [SCRIPT_SCHEDULED];
    serverNow = AT - 30_000;
    render(<MaintenanceBanner isArabic={false} />);
    const banner = await screen.findByRole('status');
    expect(banner).toHaveTextContent(/Closing for the update in 00:(30|29)/);
    expect(banner).toHaveTextContent('Save your work now.');
  });

  it('M9 while closed: update in progress', async () => {
    served = [SCRIPT_CLOSED];
    render(<MaintenanceBanner isArabic={false} />);
    const banner = await screen.findByRole('status');
    expect(banner).toHaveTextContent('Update in progress');
  });

  // Owner 2026-12-16: nobody presses anything — the page reloads itself once it is safe.
  it('M10 after the update: a page that saw it reloads itself (no button to press)', async () => {
    sessionStorage.clear();
    served = [SCRIPT_CLOSED, SCRIPT_NONE];
    const onReload = vi.fn();
    render(<MaintenanceBanner isArabic={false} onReload={onReload} />);
    await screen.findByText('Update in progress');
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    const banner = await screen.findByRole('status');
    await waitFor(() => expect(banner).toHaveTextContent('The site is back'));
    expect(banner).toHaveTextContent('This page updates itself to the new version');
    expect(screen.queryByRole('button', { name: 'Reload now' })).toBeNull();
    // Nobody is typing: after the idle time it reloads by itself, once.
    const realNow = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(realNow + 6_000);
    await waitFor(() => expect(onReload).toHaveBeenCalledTimes(1), { timeout: 2_500 });
    vi.restoreAllMocks();
  });

  it('M10b the same page that already reloaded itself and is still old shows the button instead (no loop)', async () => {
    sessionStorage.clear();
    sessionStorage.setItem('emdad:auto-reload', JSON.stringify({ 'maintenance-finished': Date.now() }));
    served = [SCRIPT_CLOSED, SCRIPT_NONE];
    const onReload = vi.fn();
    render(<MaintenanceBanner isArabic={false} onReload={onReload} />);
    await screen.findByText('Update in progress');
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('The site is back'));
    fireEvent.click(screen.getByRole('button', { name: 'Reload now' }));
    expect(onReload).toHaveBeenCalledTimes(1);
    sessionStorage.clear();
  });

  // Owner 2026-12-16: when the countdown ends and the site closes, a page that is open must not stay usable
  // (its saves fail): it goes to the update screen at once (a reload: Nginx serves the closed page).
  it('M16 the site closes while the page is open: it switches to the update screen by itself', async () => {
    sessionStorage.clear();
    served = [SCRIPT_SCHEDULED, SCRIPT_CLOSED];
    const onReload = vi.fn();
    render(<MaintenanceBanner isArabic={false} onReload={onReload} />);
    await screen.findByText(/Update in/);
    await act(async () => { window.dispatchEvent(new Event('focus')); }); // the next read: closed
    await waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
  });

  it('M17 a page opened while closed (the private review link) is not sent away', async () => {
    sessionStorage.clear();
    served = [SCRIPT_CLOSED];
    const onReload = vi.fn();
    render(<MaintenanceBanner isArabic={false} onReload={onReload} />);
    await screen.findByText('Update in progress');
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await new Promise((r) => setTimeout(r, 300));
    expect(onReload).not.toHaveBeenCalled();
  });

  it('M18 never a loop: once per update', async () => {
    sessionStorage.clear();
    sessionStorage.setItem('emdad:auto-reload', JSON.stringify({ 'maintenance-closed': Date.now() }));
    served = [SCRIPT_NONE, SCRIPT_CLOSED];
    const onReload = vi.fn();
    render(<MaintenanceBanner isArabic={false} onReload={onReload} />);
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await screen.findByText('Update in progress');
    expect(onReload).not.toHaveBeenCalled();
    sessionStorage.clear();
  });

  it('M19 in the last minute the notice is read every 3 s (the switch happens within seconds)', () => {
    const src = readFileSync(resolve(__dirname, '../../../shared/design-system-next/lib/maintenance-notice.ts'), 'utf8');
    expect(src).toMatch(/POLL_CLOSING_MS = 3_000/);
    expect(src).toMatch(/nearClosing \? POLL_CLOSING_MS/);
  });

  it('M11 a cancelled countdown simply removes the banner (no "finished" message)', async () => {
    served = [SCRIPT_SCHEDULED, SCRIPT_NONE];
    render(<MaintenanceBanner isArabic={false} />);
    await screen.findByText(/Update in/);
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await waitFor(() => expect(screen.getByRole('status')).toBeEmptyDOMElement());
  });

  it('M14 a tab hidden through the whole update still offers the reload when it comes back', async () => {
    served = [SCRIPT_SCHEDULED, SCRIPT_NONE];
    const { rerender } = render(<MaintenanceBanner isArabic={false} />);
    await screen.findByText(/Update in/);
    serverNow = AT + 20 * 60_000; // the laptop slept through the closing and the reopening
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    rerender(<MaintenanceBanner isArabic={false} />);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('The site is back'));
  });

  it('M15 an older answer arriving after a newer one is ignored', async () => {
    let release: (r: Response) => void = () => undefined;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((r) => { release = r; }) as never);
    served = [SCRIPT_NONE];
    render(<MaintenanceBanner isArabic={false} />);
    await act(async () => { window.dispatchEvent(new Event('focus')); }); // newer read: none
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await act(async () => {
      release(new Response(SCRIPT_CLOSED, { headers: { Date: new Date(serverNow).toUTCString() } }));
    });
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('M12 screen readers hear the minutes, not every second', async () => {
    served = [SCRIPT_SCHEDULED];
    render(<MaintenanceBanner isArabic={false} />);
    const banner = await screen.findByRole('status');
    expect(banner.querySelector('[data-countdown]')).toHaveAttribute('aria-hidden', 'true');
    expect(banner).toHaveTextContent(/about 10 minutes left/);
  });
});

describe('where the banner is', () => {
  it('M13 the admin portal shows it right under the top bar on every signed-in page', () => {
    const layout = readFileSync(resolve(__dirname, 'Layout.tsx'), 'utf8');
    expect(layout).toMatch(/<\/Topbar>\s*<MaintenanceBanner isArabic=\{isArabic\}/);
  });
});

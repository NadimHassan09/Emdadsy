// @vitest-environment jsdom
/**
 * Owner 2026-12-16: the page users see while the site is closed for an update (ops/server/maintenance/
 * closed.html, served by Nginx) returns to the site by itself within seconds of the update ending.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const html = readFileSync(resolve(__dirname, '../../../ops/server/maintenance/closed.html'), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)![1];

let notice = '{"state":"closed"}';
const reload = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  reload.mockClear();
  notice = '{"state":"closed"}';
  vi.stubGlobal('fetch', vi.fn(async () => new Response(notice, { headers: { 'Content-Type': 'application/json' } })));
  Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, reload } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const run = () => new Function(script)();
const tick = async (ms: number) => { await vi.advanceTimersByTimeAsync(ms); };

describe('closed page', () => {
  it('CP1 keeps the 60 s meta refresh as the fallback without JavaScript', () => {
    expect(html).toContain('<meta http-equiv="refresh" content="60">');
  });

  it('CP2 stays while the update runs, reloads within ~5 s once the notice says none', async () => {
    run();
    await tick(5_000);
    await tick(5_000);
    expect(reload).not.toHaveBeenCalled();
    notice = '{"state":"none"}';
    await tick(5_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('CP3 a countdown for another update is not "open": it does not reload', async () => {
    notice = '{"state":"scheduled","startsAt":"2026-12-16T12:00:00Z","expectedMinutes":15}';
    run();
    await tick(15_000);
    expect(reload).not.toHaveBeenCalled();
  });

  it('CP4 no fast loop: reloaded less than 30 s ago and still closed, it waits 30 s', async () => {
    sessionStorage.setItem('emdad:closed-page-reload', String(Date.now()));
    notice = '{"state":"none"}';
    run();
    await tick(29_000);
    expect(reload).not.toHaveBeenCalled();
    await tick(1_500);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('CP5 a failed check (network, bad answer) just tries again', async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('offline'));
    notice = '{"state":"none"}';
    run();
    await tick(5_000); // rejected
    await tick(5_000); // next try: open
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

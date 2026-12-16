// @vitest-environment jsdom
/**
 * Owner 2026-12-16: on a phone the scan result was a small row he did not notice, so he kept
 * scanning past problems. Every result now takes the whole screen: green when it worked, amber when
 * nothing changed (already scanned, already in that status), red when it failed. Green and amber get
 * out of the way by themselves; red waits until he has seen it. Written before the component.
 */
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SCAN_PACE } from '../../lib/scanner/scan-pace';
import { ScanResultScreen, type ScanOutcome } from './ScanResultScreen';

const ok: ScanOutcome = { tone: 'ok', headline: 'Added', code: 'OMS-2026-00123', detail: 'Ready to ship → Out for delivery' };
const warn: ScanOutcome = { tone: 'warning', headline: 'Already scanned', code: 'OMS-2026-00123' };
const bad: ScanOutcome = { tone: 'error', headline: 'Not added', code: 'OMS-2026-00999', detail: 'No order found for OMS-2026-00999.' };

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const show = (outcome: ScanOutcome | null, props: Partial<Parameters<typeof ScanResultScreen>[0]> = {}) => {
  const onDone = vi.fn();
  const utils = render(<ScanResultScreen outcome={outcome} onDone={onDone} isArabic={false} {...props} />);
  return { onDone, ...utils };
};
const layer = () => screen.getByTestId('scan-result-screen');

describe('ScanResultScreen — one big result per scan', () => {
  it('RS1: nothing to show → nothing on screen', () => {
    show(null);
    expect(screen.queryByTestId('scan-result-screen')).toBeNull();
  });

  it('RS2: green shows what happened, the code, the detail; announced politely; closes itself after 1.2 s', () => {
    const { onDone } = show(ok);
    expect(layer()).toHaveAttribute('data-tone', 'ok');
    expect(screen.getByRole('status')).toHaveTextContent('Added');
    expect(screen.getByText('OMS-2026-00123')).toBeInTheDocument();
    expect(screen.getByText('Ready to ship → Out for delivery')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(SCAN_PACE.showMs.ok - 50));
    expect(onDone).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(100));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('RS3: amber stays a little longer (2 s), then closes itself', () => {
    const { onDone } = show(warn);
    expect(layer()).toHaveAttribute('data-tone', 'warning');
    act(() => vi.advanceTimersByTime(SCAN_PACE.showMs.ok + 100));
    expect(onDone).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(SCAN_PACE.showMs.warning));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('RS4: red never closes by itself, is an alert, and has a "Scan next" button', () => {
    const { onDone } = show(bad);
    expect(layer()).toHaveAttribute('data-tone', 'error');
    expect(screen.getByRole('alertdialog')).toHaveTextContent('No order found for OMS-2026-00999.');
    act(() => vi.advanceTimersByTime(60_000));
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /scan next/i })).toBeInTheDocument();
  });

  it('RS5: a tap on red in the first 0.8 s (a stray touch while scanning) does nothing; after it, closes', () => {
    const { onDone } = show(bad);
    fireEvent.click(screen.getByRole('button', { name: /scan next/i }));
    act(() => vi.advanceTimersByTime(SCAN_PACE.errorTapGuardMs - 100));
    fireEvent.click(screen.getByRole('button', { name: /scan next/i }));
    expect(onDone).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(200));
    fireEvent.click(screen.getByRole('button', { name: /scan next/i }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('RS6: red takes Enter / Escape after the guard (hardware scanner users, keyboard)', () => {
    const { onDone } = show(bad);
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onDone).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(SCAN_PACE.errorTapGuardMs + 10));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('RS7: green and amber close early on a tap anywhere (he is already on the next parcel)', () => {
    const { onDone } = show(ok);
    fireEvent.click(layer());
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('RS8: a new result while one is shown replaces it and its timer starts again', () => {
    const { onDone, rerender } = show(ok);
    act(() => vi.advanceTimersByTime(SCAN_PACE.showMs.ok - 200));
    const next: ScanOutcome = { ...ok, code: 'OMS-2026-00124' };
    rerender(<ScanResultScreen outcome={next} onDone={onDone} isArabic={false} />);
    expect(screen.getByText('OMS-2026-00124')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(400));
    expect(onDone).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(SCAN_PACE.showMs.ok));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('RS9: shows the running count of the session (done / no change / problems)', () => {
    show(ok, { counts: { ok: 12, warning: 2, error: 1 } });
    const tally = screen.getByTestId('scan-result-tally');
    expect(tally).toHaveTextContent('12');
    expect(tally).toHaveTextContent('2');
    expect(tally).toHaveTextContent('1');
  });

  it('RS10: Arabic — right-to-left, Arabic button text, the order number stays left-to-right', () => {
    show(bad, { isArabic: true });
    expect(layer()).toHaveAttribute('dir', 'rtl');
    expect(screen.getByRole('button', { name: 'مسح التالي' })).toBeInTheDocument();
    expect(screen.getByText('OMS-2026-00999')).toHaveAttribute('dir', 'ltr');
  });

  it('RS11: a very long message or code wraps instead of running off the phone screen', () => {
    const long: ScanOutcome = { tone: 'error', headline: 'Not added', code: 'X'.repeat(120), detail: 'word '.repeat(80) };
    show(long);
    expect(screen.getByText('X'.repeat(120)).className).toMatch(/break-all|break-words|anywhere/);
  });

  it('RS12: drawn above the scan window: its own layer on the page, above --z-max (the admin app lifts dialogs there)', () => {
    show(ok);
    expect(layer().parentElement).toBe(document.body);
    expect(layer().className).toMatch(/fixed/);
    expect(layer().style.zIndex).toMatch(/var\(--z-max, 100\) \+ 10/);
  });

  it('RS13: each colour has its own icon shape, so it does not rely on colour alone', () => {
    const { rerender, onDone } = show(ok);
    const iconOf = () => layer().querySelector('[data-result-icon]')!.className;
    const okIcon = iconOf();
    rerender(<ScanResultScreen outcome={warn} onDone={onDone} isArabic={false} />);
    const warnIcon = iconOf();
    rerender(<ScanResultScreen outcome={bad} onDone={onDone} isArabic={false} />);
    const badIcon = iconOf();
    expect(new Set([okIcon, warnIcon, badIcon]).size).toBe(3);
  });

  // Client 2026-12-16 (second answer): he now likes "اضغط للمتابعة" and wants it back. The screens
  // still close by themselves at the shorter times; the text and the bar both stay.
  it('RS15: green and amber show "Tap to continue" above the countdown bar, and still close by themselves', () => {
    for (const outcome of [ok, warn]) {
      const { unmount } = show(outcome);
      expect(layer()).toHaveTextContent('Tap to continue');
      expect(layer().querySelector('[data-countdown]')).not.toBeNull();
      unmount();
    }
    show(ok, { isArabic: true });
    expect(layer()).toHaveTextContent('اضغط للمتابعة');
    cleanup();
    show(bad, { isArabic: true });
    expect(layer()).not.toHaveTextContent('اضغط للمتابعة'); // red keeps its "مسح التالي" button instead
  });

  it('RS14: the reason does not repeat the order number already shown in the chip', () => {
    show({ tone: 'error', headline: 'Not added', code: 'OMS-2026-00001', detail: 'OMS-2026-00001 is not out for delivery.' });
    expect(screen.getByText('Is not out for delivery.')).toBeInTheDocument();
    cleanup();
    show({ tone: 'error', headline: 'لم تتم الإضافة', code: 'OMS-2026-00001', detail: 'OMS-2026-00001 ليس خارجًا للتسليم.' }, { isArabic: true });
    expect(screen.getByText('ليس خارجًا للتسليم.')).toBeInTheDocument();
    cleanup();
    show({ tone: 'error', headline: 'Not added', code: 'BAB-77', detail: 'No order found for BAB-77.' });
    expect(screen.getByText('No order found for BAB-77.')).toBeInTheDocument(); // not at the start: kept
  });
});

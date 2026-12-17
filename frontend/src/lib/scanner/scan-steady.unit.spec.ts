/**
 * Owner 2026-12-16: "the QR scanner is very, very fast; he scans many things by mistake; his reaction
 * is much slower than the scanner". Written before the code, from how staff actually hold a phone:
 * - sweeping the phone across a table of parcels must not record every waybill it passes;
 * - a waybill he stops on is recorded once it is held steady (several frames, a quarter second);
 * - after the result screen closes, the same waybill still in front of the camera is not read again
 *   at once; a different waybill is.
 * Frames are ~33 ms apart, like a phone camera at 30 fps.
 */
import { describe, expect, it } from 'vitest';

import { SCAN_PACE } from './scan-pace';
import { emptyScanState, steadyPick, type ScanState } from './scan-steady';

type Hit = { text: string; format: string; box?: { x: number; y: number; width: number; height: number } };
const FRAME = { width: 1920, height: 1080 };
const centre = (text: string): Hit => ({ text, format: 'qr_code', box: { x: 860, y: 440, width: 200, height: 200 } });
const side = (text: string): Hit => ({ text, format: 'qr_code', box: { x: 100, y: 100, width: 200, height: 200 } });

/** Runs frames from `start`, one every `step` ms; returns every code reported and the final state. */
function run(frames: Hit[][], opts: { start?: number; step?: number; state?: ScanState } = {}) {
  const step = opts.step ?? 33;
  let state = opts.state ?? emptyScanState();
  let now = opts.start ?? 10_000;
  const reported: { text: string; at: number }[] = [];
  for (const hits of frames) {
    const r = steadyPick(hits, state, now, FRAME);
    state = r.state;
    if (r.report) reported.push({ text: r.report.text, at: now });
    now += step;
  }
  return { reported, state, now };
}
const hold = (hit: Hit, n: number) => Array.from({ length: n }, () => [hit]);

describe('Steady read — a code counts only once it is held, not when the phone passes over it', () => {
  it('ST1: the agreed values: 3 frames, 250 ms, 1.5 s same-code block', () => {
    expect(SCAN_PACE.steadyFrames).toBe(3);
    expect(SCAN_PACE.steadyMs).toBe(250);
    expect(SCAN_PACE.sameCodeBlockMs).toBe(1500);
  });

  it('ST1b (owner 2026-12-16, "the delay is too much"): green is a short flash, amber about a second, red still waits', () => {
    expect(SCAN_PACE.showMs.ok).toBeLessThanOrEqual(600);
    expect(SCAN_PACE.showMs.ok).toBeGreaterThanOrEqual(400); // still long enough to see the order number
    expect(SCAN_PACE.showMs.warning).toBeLessThanOrEqual(1100);
    expect(SCAN_PACE.showMs.warning).toBeGreaterThan(SCAN_PACE.showMs.ok);
    expect(SCAN_PACE.errorTapGuardMs).toBe(800);
  });

  it('ST2: a waybill seen in one frame only (phone swept past it) is never recorded', () => {
    expect(run([[centre('OMS-1')], [], [], [], [], [], [], [], [], []]).reported).toEqual([]);
  });

  it('ST3: sweeping across three parcels, then stopping on the fourth → only the fourth is recorded', () => {
    const frames = [...hold(centre('OMS-1'), 2), ...hold(centre('OMS-2'), 3), ...hold(centre('OMS-3'), 2), ...hold(centre('OMS-4'), 12)];
    expect(run(frames).reported.map((r) => r.text)).toEqual(['OMS-4']);
  });

  it('ST4: a held waybill is recorded once it has been in view 250 ms — not on the first frame, and only once', () => {
    const { reported } = run(hold(centre('OMS-7'), 30), { start: 0 });
    expect(reported).toHaveLength(1);
    expect(reported[0].at).toBeGreaterThanOrEqual(250);
    expect(reported[0].at).toBeLessThanOrEqual(300);
  });

  it('ST5: a very fast decoder (many frames in 100 ms) still waits for the 250 ms', () => {
    const { reported } = run(hold(centre('OMS-7'), 10), { step: 10 });
    expect(reported).toEqual([]);
  });

  it('ST6: one blank frame while held (the decoder blinked) does not restart the count', () => {
    const frames = [...hold(centre('OMS-8'), 4), [], ...hold(centre('OMS-8'), 6)];
    const { reported } = run(frames, { start: 0 });
    expect(reported.map((r) => r.text)).toEqual(['OMS-8']);
    expect(reported[0].at).toBeLessThan(400);
  });

  it('ST7: the code goes out of view for longer than a blink → the count starts again', () => {
    const frames = [...hold(centre('OMS-8'), 5), [], [], [], [], [], [], ...hold(centre('OMS-8'), 4)];
    expect(run(frames).reported).toEqual([]);
  });

  it('ST8: aiming moves to another waybill half-way → the count starts again for the new one', () => {
    const frames = [...hold(centre('OMS-1'), 5), ...hold(centre('OMS-2'), 5)];
    expect(run(frames).reported).toEqual([]);
    const longer = [...hold(centre('OMS-1'), 5), ...hold(centre('OMS-2'), 10)];
    expect(run(longer).reported.map((r) => r.text)).toEqual(['OMS-2']);
  });

  it('ST9: two waybills in view → only the one under the guide (centre) is held and recorded', () => {
    const frames = Array.from({ length: 12 }, () => [side('OMS-SIDE'), centre('OMS-AIMED')]);
    expect(run(frames).reported.map((r) => r.text)).toEqual(['OMS-AIMED']);
  });

  it('ST10: the waybill\'s second QR (tracking number, right beside it) is not a second scan', () => {
    const order = centre('OMS-9');
    const tracking: Hit = { text: 'BAB123456', format: 'qr_code', box: { x: 1070, y: 440, width: 200, height: 200 } };
    const frames = Array.from({ length: 20 }, () => [order, tracking]);
    expect(run(frames).reported).toHaveLength(1);
  });
});

describe('Same-code block — after the result screen, the waybill still in front is not read again at once', () => {
  it('SB1: same waybill still in view after the screen closes → not read again for 1.5 s', () => {
    const first = run(hold(centre('OMS-5'), 12));
    expect(first.reported).toHaveLength(1);
    // The result screen was up 1.2 s (camera paused, no frames). It closes; the waybill is still there.
    const after = run(hold(centre('OMS-5'), 30), { start: first.now + 1200, state: first.state });
    expect(after.reported).toEqual([]);
  });

  it('SB2: a different waybill right after the screen closes is read (after its own steady 250 ms)', () => {
    const first = run(hold(centre('OMS-5'), 12));
    const after = run(hold(centre('OMS-6'), 12), { start: first.now + 1200, state: first.state });
    expect(after.reported.map((r) => r.text)).toEqual(['OMS-6']);
  });

  it('SB3: the same waybill shown again after the block → read again (the window marks it "already scanned")', () => {
    const first = run(hold(centre('OMS-5'), 12));
    const later = run(hold(centre('OMS-5'), 12), { start: first.reported[0].at + SCAN_PACE.sameCodeBlockMs + 100, state: first.state });
    expect(later.reported.map((r) => r.text)).toEqual(['OMS-5']);
  });

  it('SB4: the block counts from when the screen closes, not from the scan: a long red screen does not use it up', () => {
    const first = run(hold(centre('OMS-5'), 12));
    // A red result stayed 10 s until tapped; the window tells the reader the pause ended now.
    const resumedAt = first.now + 10_000;
    const state = { ...first.state, block: first.state.block ? { ...first.state.block, until: resumedAt + SCAN_PACE.sameCodeBlockMs } : null };
    const after = run(hold(centre('OMS-5'), 30), { start: resumedAt, state });
    expect(after.reported).toEqual([]);
  });

  it('SB5: empty or unreadable text in a frame is ignored', () => {
    const blank: Hit = { text: '   ', format: 'qr_code', box: centre('x').box };
    expect(run(hold(blank, 20)).reported).toEqual([]);
  });
});

/**
 * Client 2026-12-17, «وقت التحقق طويل جدا لل OMS returns» (return scan takes far too long). Measured
 * in a real browser on the ZXing decoder (the one iPhones, and Android phones whose own detector fails,
 * use): frames reach the steady check one per decode, not every 33 ms. At ~150 ms per frame a held
 * waybill took 1.4 s; at 180 ms and 258 ms per frame it was NEVER recorded, because every frame came
 * more than `gapMs` (150 ms) after the last one and the count restarted. Phones decode several times
 * slower than the PC that measured this, so the steady rule must follow the decoder's own pace.
 */
describe('Slow decoder — a held waybill is still recorded when each frame takes longer than 150 ms', () => {
  for (const step of [180, 260, 400]) {
    it(`SL1 (${step} ms per frame): a held waybill is recorded after 3 frames, not never`, () => {
      const { reported } = run(hold(centre('OMS-R1'), 12), { start: 0, step });
      expect(reported.map((r) => r.text)).toEqual(['OMS-R1']);
      expect(reported[0].at).toBeLessThanOrEqual(step * 2); // frames at 0, step, 2·step
    });
  }

  it('SL2: at a slow pace a waybill seen in one frame only (phone swept past) is still never recorded', () => {
    expect(run([[centre('OMS-1')], [], [], [], [], []], { step: 260 }).reported).toEqual([]);
    const frames = [[centre('OMS-1')], [centre('OMS-2')], [centre('OMS-3')], ...hold(centre('OMS-4'), 4)];
    expect(run(frames, { step: 260 }).reported.map((r) => r.text)).toEqual(['OMS-4']);
  });

  it('SL3: at a slow pace one blank frame (the decoder blinked) does not restart the count; a longer gap does', () => {
    const blink = [...hold(centre('OMS-8'), 2), [], ...hold(centre('OMS-8'), 1)];
    expect(run(blink, { step: 260 }).reported.map((r) => r.text)).toEqual(['OMS-8']);
    const away = [...hold(centre('OMS-8'), 2), [], [], [], ...hold(centre('OMS-8'), 1)];
    expect(run(away, { step: 260 }).reported).toEqual([]);
  });

  it('SL4: a pause with no frames (result screen up) does not stretch the blink allowance afterwards', () => {
    const first = run(hold(centre('OMS-5'), 12), { step: 33 });
    expect(first.reported).toHaveLength(1);
    // Screen up 3 s, then a fast decoder again: a code seen once, gone for 300 ms, seen twice → not steady.
    const frames = [[centre('OMS-6')], ...Array.from({ length: 9 }, () => []), [centre('OMS-6')], [centre('OMS-6')]];
    expect(run(frames, { start: first.now + 3000, step: 33, state: first.state }).reported).toEqual([]);
  });
});

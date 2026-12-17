import type { ScanHit } from './detector';
import { SCAN_PACE } from './scan-pace';
import { analyseFrame, markSeen, type SeenCode } from './scan-hold';
import { scanKey } from './scan-list';
import { cleanScanText } from './scan-text';

/** The code being aimed at, not yet recorded. */
export type Steady = { key: string; first: number; last: number; frames: number } | null;
/** The code just recorded: not read again until `until` (the window moves it on while its result is shown). */
export type Block = { key: string; until: number } | null;
/** When the last frame was read and the usual time between frames (the decoder's own pace). */
export type FramePace = { at: number; ms: number } | null;
export type ScanState = { recent: SeenCode[]; steady: Steady; block: Block; pace?: FramePace };

export const emptyScanState = (): ScanState => ({ recent: [], steady: null, block: null, pace: null });

/**
 * Client 2026-12-17 («وقت التحقق طويل جدا»): frames reach this check one per decode. On the ZXing
 * decoder (iPhones; Android phones whose own detector fails) one frame can take 150–400 ms, so a fixed
 * 150 ms blink allowance restarted the count on every frame and a held waybill was never recorded.
 * The allowance is now one missed frame at the decoder's own pace, never less than `gapMs`. A gap
 * longer than PAUSE_MS is a pause (result screen up, tab hidden), not the decoder's pace.
 */
const PAUSE_MS = 1000;
const MAX_FRAME_MS = 500;

function nextPace(pace: FramePace | undefined, now: number): FramePace {
  const step = pace ? now - pace.at : 0;
  if (!pace || step <= 0 || step > PAUSE_MS) return { at: now, ms: pace?.ms ?? 0 };
  const ms = pace.ms > 0 ? pace.ms * 0.6 + step * 0.4 : step;
  return { at: now, ms: Math.min(ms, MAX_FRAME_MS) };
}

/** Longest time a held code may go unseen and still count as held: a blink of one frame. */
export function blinkAllowanceMs(pace: FramePace | undefined, gapMs = SCAN_PACE.gapMs): number {
  return Math.max(gapMs, Math.round((pace?.ms ?? 0) * 2.2));
}

/**
 * One camera frame → the code to record, if any (see scan-pace.ts). A code is reported only after it
 * has been aimed at steadily; the code just recorded stays "seen" while it is blocked, so a waybill
 * still held in front of the camera is never recorded twice.
 */
export function steadyPick(
  hits: ScanHit[],
  state: ScanState,
  now: number,
  frame?: { width: number; height: number },
  pace = SCAN_PACE,
): { report: ScanHit | null; state: ScanState } {
  const block = state.block && now < state.block.until ? state.block : null;
  const framePace = nextPace(state.pace, now);
  const gapMs = blinkAllowanceMs(framePace, pace.gapMs);
  // The blocked code counts as "seen" only while it is actually in the picture; once it has left the
  // camera it is free again when the block ends (shown again later → the window says "already scanned").
  const inView = block && hits.some((h) => scanKey(cleanScanText(h.text)) === block.key);
  const recent = inView ? [...state.recent.filter((s) => s.key !== block.key), { key: block.key, at: now }] : state.recent;
  const a = analyseFrame(hits, recent, now, frame);

  if (!a.fresh) {
    const steady = state.steady && now - state.steady.last <= gapMs ? state.steady : null;
    return { report: null, state: { recent: markSeen(a, now, false), steady, block, pace: framePace } };
  }

  const same = state.steady && state.steady.key === a.fresh.key && now - state.steady.last <= gapMs;
  const steady = same
    ? { ...state.steady!, last: now, frames: state.steady!.frames + 1 }
    : { key: a.fresh.key, first: now, last: now, frames: 1 };

  if (steady.frames >= pace.steadyFrames && now - steady.first >= pace.steadyMs) {
    return {
      report: a.fresh.hit,
      state: { recent: markSeen(a, now, true), steady: null, block: { key: a.fresh.key, until: now + pace.sameCodeBlockMs }, pace: framePace },
    };
  }
  return { report: null, state: { recent: markSeen(a, now, false), steady, block, pace: framePace } };
}

/** While the result screen is up the camera does not read; the block runs from when it closes. */
export function holdBlock(state: ScanState, now: number, pace = SCAN_PACE): ScanState {
  return state.block ? { ...state, block: { ...state.block, until: Math.max(state.block.until, now + pace.sameCodeBlockMs) } } : state;
}

import type { ScanHit } from './detector';
import { SCAN_PACE } from './scan-pace';
import { analyseFrame, markSeen, type SeenCode } from './scan-hold';
import { scanKey } from './scan-list';
import { cleanScanText } from './scan-text';

/** The code being aimed at, not yet recorded. */
export type Steady = { key: string; first: number; last: number; frames: number } | null;
/** The code just recorded: not read again until `until` (the window moves it on while its result is shown). */
export type Block = { key: string; until: number } | null;
export type ScanState = { recent: SeenCode[]; steady: Steady; block: Block };

export const emptyScanState = (): ScanState => ({ recent: [], steady: null, block: null });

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
  // The blocked code counts as "seen" only while it is actually in the picture; once it has left the
  // camera it is free again when the block ends (shown again later → the window says "already scanned").
  const inView = block && hits.some((h) => scanKey(cleanScanText(h.text)) === block.key);
  const recent = inView ? [...state.recent.filter((s) => s.key !== block.key), { key: block.key, at: now }] : state.recent;
  const a = analyseFrame(hits, recent, now, frame);

  if (!a.fresh) {
    const steady = state.steady && now - state.steady.last <= pace.gapMs ? state.steady : null;
    return { report: null, state: { recent: markSeen(a, now, false), steady, block } };
  }

  const same = state.steady && state.steady.key === a.fresh.key && now - state.steady.last <= pace.gapMs;
  const steady = same
    ? { ...state.steady!, last: now, frames: state.steady!.frames + 1 }
    : { key: a.fresh.key, first: now, last: now, frames: 1 };

  if (steady.frames >= pace.steadyFrames && now - steady.first >= pace.steadyMs) {
    return {
      report: a.fresh.hit,
      state: { recent: markSeen(a, now, true), steady: null, block: { key: a.fresh.key, until: now + pace.sameCodeBlockMs } },
    };
  }
  return { report: null, state: { recent: markSeen(a, now, false), steady, block } };
}

/** While the result screen is up the camera does not read; the block runs from when it closes. */
export function holdBlock(state: ScanState, now: number, pace = SCAN_PACE): ScanState {
  return state.block ? { ...state, block: { ...state.block, until: Math.max(state.block.until, now + pace.sameCodeBlockMs) } } : state;
}

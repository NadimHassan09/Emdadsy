/**
 * Owner 2026-12-16: the scanner read faster than staff can react, so waybills were recorded by
 * mistake and results went unnoticed. One place for every scan window's pace:
 * - steady read: a code counts once it has been aimed at for 3 frames over at least 250 ms, so a
 *   parcel the phone only passes over is never recorded; a blank frame shorter than `gapMs` (the
 *   decoder blinked) does not restart the count;
 * - after each scan the camera stops reading while the result screen is shown;
 * - the code just scanned is not read again for 1.5 s after the screen closes (the duplicate filter
 *   Scandit documents for manual scanning);
 * - green closes by itself after 0.5 s, amber after 1 s; red waits for a tap, which only counts after
 *   0.8 s so a stray touch cannot close it unseen. (Client 2026-12-16, "the delay is too much": green
 *   was 1.2 s and amber 2 s, so every good scan cost ~1.7 s; a success should confirm, not stop him.)
 * Tests may shorten the screen times; the values themselves are checked in scan-steady.unit.spec.ts.
 */
export const SCAN_PACE = {
  steadyFrames: 3,
  steadyMs: 250,
  gapMs: 150,
  sameCodeBlockMs: 1500,
  showMs: { ok: 500, warning: 1000 },
  errorTapGuardMs: 800,
};

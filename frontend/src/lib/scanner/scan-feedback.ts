/**
 * One sound (and, where the phone allows it, one vibration) per scan result, the same in every scan
 * window. Warehouses are loud and staff wear headphones, so the screen colour is the main signal and
 * these back it up. Before this, two windows each had their own copy and opened a new AudioContext on
 * every scan, which browsers warn about and may limit over a long shift; one context is now shared.
 * iPhone browsers do not vibrate; they get the sound and the screen.
 */
export type ScanTone = 'ok' | 'warning' | 'error';

let shared: AudioContext | null = null;

function audio(): AudioContext | null {
  try {
    const Ctx =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    if (!shared || shared.state === 'closed') shared = new Ctx();
    if (shared.state === 'suspended') void shared.resume().catch(() => undefined);
    return shared;
  } catch {
    return null;
  }
}

function note(ctx: AudioContext, type: OscillatorType, freq: number, start: number, length: number, volume: number) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(volume, start);
  gain.gain.exponentialRampToValueAtTime(0.001, start + length);
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + length);
}

/** ok: two rising notes. warning: two even mid notes. error: one long low buzz. */
export function playScanSound(tone: ScanTone): void {
  const ctx = audio();
  if (!ctx) return;
  try {
    const t = ctx.currentTime;
    if (tone === 'ok') {
      note(ctx, 'sine', 880, t, 0.12, 0.16); // A5
      note(ctx, 'sine', 1318.5, t + 0.11, 0.18, 0.16); // E6
    } else if (tone === 'warning') {
      note(ctx, 'triangle', 587.3, t, 0.14, 0.14); // D5
      note(ctx, 'triangle', 587.3, t + 0.18, 0.14, 0.14);
    } else {
      note(ctx, 'sawtooth', 196, t, 0.45, 0.2); // G3
    }
  } catch {
    /* sound blocked: the screen still shows the result */
  }
}

const PATTERN: Record<ScanTone, number | number[]> = { ok: 40, warning: [60, 80, 60], error: [220, 90, 220] };

export function vibrateScan(tone: ScanTone): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(PATTERN[tone]);
  } catch {
    /* not supported */
  }
}

export function scanFeedback(tone: ScanTone): void {
  playScanSound(tone);
  vibrateScan(tone);
}

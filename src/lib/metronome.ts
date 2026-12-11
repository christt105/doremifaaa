import type { Click } from './click';
import type { MeasureMeter } from './meter';

const EPS = 1e-6;

export const DEFAULT_METER: MeasureMeter = { start: 0, length: 1, beats: 4, unit: 0.25 };

/** One measure of clicks, accented on the first, starting at `start` (seconds). */
export function countIn(beats: number, secondsPerBeat: number, start = 0): Click[] {
  return Array.from({ length: beats }, (_, i) => ({ at: start + i * secondsPerBeat, accent: i === 0 }));
}

/** Clicks on every beat from beat 0 up to (excluding) `beats`, accented on each downbeat. Times are `i * secondsPerBeat`. */
export function beatClicks(beats: number, perMeasure: number, secondsPerBeat: number): Click[] {
  return Array.from({ length: Math.max(0, beats) }, (_, i) => ({ at: i * secondsPerBeat, accent: i % perMeasure === 0 }));
}

/** Where the beat grid of a measure starts, in whole notes: its start, or for a pickup where a full measure ending with it would start. */
function barStart(meter: MeasureMeter): number {
  const nominal = meter.beats * meter.unit;
  return meter.length < nominal - EPS ? meter.start + meter.length - nominal : meter.start;
}

/**
 * Beat positions of a measure in whole notes. A measure shorter than its meter (pickup) has its beats aligned to its end,
 * so the next downbeat falls on time.
 */
export function measureBeats(meter: MeasureMeter): Click[] {
  const end = meter.start + meter.length;
  const anchor = barStart(meter);
  const out: Click[] = [];
  for (let k = 0; anchor + k * meter.unit < end - EPS; k++) {
    const at = anchor + k * meter.unit;
    if (at >= meter.start - EPS) out.push({ at, accent: k % meter.beats === 0 });
  }
  return out;
}

/** Beat positions (whole notes) of the measures in `first..last`, within `[from, until)`. */
export function scoreBeats(meters: MeasureMeter[], first: number, last: number, from: number, until: number): Click[] {
  const out: Click[] = [];
  for (let m = Math.max(0, first); m <= last && m < meters.length; m++) {
    for (const beat of measureBeats(meters[m])) if (beat.at >= from - EPS && beat.at < until - EPS) out.push(beat);
  }
  return out;
}

/**
 * Count-in before score time `time` inside `meter`, in whole notes relative to `time` (all negative): one full measure ending where the
 * beat grid of `meter` starts, then the beats of `meter` before `time`. Pickups and mid-measure starts keep the beat and accents of the piece.
 */
export function countInBeats(meter: MeasureMeter, time: number): Click[] {
  const first = barStart(meter) - meter.beats * meter.unit;
  const out: Click[] = [];
  for (let k = 0; first + k * meter.unit < time - EPS; k++) out.push({ at: first + k * meter.unit - time, accent: k % meter.beats === 0 });
  return out;
}

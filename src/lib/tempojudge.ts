import { expectedNotes, type Hand, type Step } from './follower';
import type { Segment } from './playback';

/** `null` when the step has nothing to play for the hand, `pending` while some of its notes are still open. */
export type TempoVerdict = 'ok' | 'miss' | 'pending' | null;

export type TempoEvent = { kind: 'hit'; step: number; complete: boolean } | { kind: 'wrong'; measure: number } | { kind: 'ignored' };

interface ExpectedNote {
  midi: number;
  at: number;
  window: number;
  measure: number;
  step: number;
  state: 'pending' | 'hit' | 'miss';
}

const MIN_WINDOW = 0.12;
const BEAT_FRACTION = 0.25;

/** Seconds either side of an onset in which a note still counts as on time. */
export function judgeWindow(bpm: number, speed: number): number {
  return Math.max(MIN_WINDOW, (BEAT_FRACTION * 60) / (Math.max(1, bpm) * speed));
}

/**
 * Judges notes played against the timeline of a tempo run. Times are seconds on the run clock. The first segment is expected to carry a
 * count-in lead: notes before its first onset window are ignored. When `again` is given it repeats back to back after the first segment.
 */
export class TempoJudge {
  hits = 0;
  misses = 0;
  wrongs = 0;
  readonly errors = new Map<number, number>();
  private notes: ExpectedNote[] = [];
  private passEnd: number;
  private first = 0;
  private readonly opening: number;

  constructor(
    private readonly steps: Step[],
    first: Segment,
    private readonly hand: Hand,
    private readonly speed: number,
    private readonly again: Segment | null = null
  ) {
    this.append(first, 0);
    this.passEnd = first.end;
    this.opening = this.notes.length > 0 ? this.notes[0].at - this.notes[0].window : Infinity;
  }

  get judged(): number {
    return this.hits + this.misses;
  }

  private append(seg: Segment, offset: number): void {
    for (const cue of seg.cues) {
      const step = this.steps[cue.index];
      for (const midi of expectedNotes(step, this.hand)) {
        this.notes.push({ midi, at: offset + cue.at, window: judgeWindow(step.bpm, this.speed), measure: step.measure, step: cue.index, state: 'pending' });
      }
    }
  }

  private extend(time: number): void {
    if (!this.again || this.again.end <= 0) return;
    while (this.passEnd - this.again.end <= time) {
      this.append(this.again, this.passEnd);
      this.passEnd += this.again.end;
    }
  }

  private bump(measure: number): void {
    this.errors.set(measure, (this.errors.get(measure) ?? 0) + 1);
  }

  private measureAt(time: number): number {
    let measure = this.notes[0]?.measure ?? 0;
    for (const n of this.notes) {
      if (n.at > time) break;
      measure = n.measure;
    }
    return measure;
  }

  noteOn(midi: number, time: number): TempoEvent {
    this.extend(time);
    if (time < this.opening) return { kind: 'ignored' };
    let best: ExpectedNote | null = null;
    for (const n of this.notes) {
      if (n.at - n.window > time) break;
      if (n.state !== 'pending' || n.midi !== midi || Math.abs(n.at - time) > n.window) continue;
      if (!best || Math.abs(n.at - time) < Math.abs(best.at - time)) best = n;
    }
    if (best) {
      const hit = best;
      hit.state = 'hit';
      this.hits++;
      return { kind: 'hit', step: hit.step, complete: this.notes.every((n) => n.step !== hit.step || n.at !== hit.at || n.state === 'hit') };
    }
    const last = this.notes[this.notes.length - 1];
    if (!this.again && (!last || time > last.at + last.window)) return { kind: 'ignored' };
    const measure = this.measureAt(time);
    this.wrongs++;
    this.bump(measure);
    return { kind: 'wrong', measure };
  }

  /** Marks as missed every pending note whose window ended before `time`. */
  advance(time: number): void {
    this.extend(time);
    let settled = true;
    for (let i = this.first; i < this.notes.length; i++) {
      const n = this.notes[i];
      if (n.at - n.window > time) break;
      if (n.state === 'pending' && n.at + n.window < time) {
        n.state = 'miss';
        this.misses++;
        this.bump(n.measure);
      }
      if (settled && n.state !== 'pending') this.first = i + 1;
      else settled = false;
    }
  }

  /** Outcome of the latest occurrence of a step that started at or before `time`. */
  verdict(step: number, time: number): TempoVerdict {
    let last = -Infinity;
    for (const n of this.notes) if (n.step === step && n.at <= time + 1e-6) last = Math.max(last, n.at);
    if (last === -Infinity) return null;
    const group = this.notes.filter((n) => n.step === step && n.at === last);
    if (group.some((n) => n.state === 'miss')) return 'miss';
    return group.every((n) => n.state === 'hit') ? 'ok' : 'pending';
  }

  worstMeasures(n = 5): { measure: number; errors: number }[] {
    return [...this.errors.entries()]
      .map(([measure, errors]) => ({ measure, errors }))
      .sort((a, b) => b.errors - a.errors || a.measure - b.measure)
      .slice(0, n);
  }
}

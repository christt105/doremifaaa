import { describe, expect, it } from 'vitest';
import type { Step } from '../src/lib/follower';
import type { MeasureMeter } from '../src/lib/meter';
import { beatClicks, countIn, countInBeats, measureBeats, scoreBeats } from '../src/lib/metronome';
import { secondsAt, segment } from '../src/lib/playback';

const meter = (start: number, beats: number, denominator: number, length = beats / denominator): MeasureMeter => ({ start, length, beats, unit: 1 / denominator });
const note = (midi: number, length = 0.25) => ({ midi, hand: 'right' as const, length });
const ats = (clicks: { at: number }[]) => clicks.map((c) => +c.at.toFixed(6));
const accents = (clicks: { accent: boolean }[]) => clicks.map((c) => (c.accent ? 1 : 0));

describe('count-in and beat clicks', () => {
  it('counts one measure with an accent on the first click', () => {
    const c = countIn(4, 0.5);
    expect(ats(c)).toEqual([0, 0.5, 1, 1.5]);
    expect(accents(c)).toEqual([1, 0, 0, 0]);
  });

  it('can start before zero', () => {
    expect(ats(countIn(4, 0.5, -2))).toEqual([-2, -1.5, -1, -0.5]);
  });

  it('accents every downbeat of a beat run', () => {
    const c = beatClicks(8, 4, 0.5);
    expect(c).toHaveLength(8);
    expect(accents(c)).toEqual([1, 0, 0, 0, 1, 0, 0, 0]);
    expect(ats(c)[7]).toBe(3.5);
  });
});

describe('beats of a measure', () => {
  it('clicks every quarter in 4/4 and 3/4', () => {
    expect(measureBeats(meter(0, 4, 4)).map((c) => c.at)).toEqual([0, 0.25, 0.5, 0.75]);
    expect(accents(measureBeats(meter(1, 3, 4)))).toEqual([1, 0, 0]);
    expect(measureBeats(meter(1, 3, 4)).map((c) => c.at)).toEqual([1, 1.25, 1.5]);
  });

  it('clicks every eighth in 6/8 and every half in 2/2', () => {
    expect(measureBeats(meter(0, 6, 8))).toHaveLength(6);
    expect(measureBeats(meter(0, 2, 2)).map((c) => c.at)).toEqual([0, 0.5]);
  });

  it('aligns the beats of a pickup measure to its end', () => {
    const pickup = measureBeats(meter(0, 4, 4, 0.5));
    expect(pickup.map((c) => c.at)).toEqual([0, 0.25]);
    expect(accents(pickup)).toEqual([0, 0]);
    const next = measureBeats(meter(0.5, 4, 4));
    expect(next[0]).toEqual({ at: 0.5, accent: true });
  });

  it('collects the beats of a range of measures inside a window', () => {
    const meters = [meter(0, 4, 4), meter(1, 4, 4), meter(2, 4, 4)];
    expect(scoreBeats(meters, 0, 1, 0, Infinity)).toHaveLength(8);
    expect(scoreBeats(meters, 1, 1, 1.5, Infinity).map((c) => c.at)).toEqual([1.5, 1.75]);
  });
});

describe('score timeline', () => {
  const steps: Step[] = [
    { notes: [note(60)], measure: 0, time: 0, bpm: 120 },
    { notes: [note(62)], measure: 0, time: 0.5, bpm: 120 },
    { notes: [note(64)], measure: 1, time: 1, bpm: 60 },
    { notes: [note(65)], measure: 1, time: 1.5, bpm: 60 }
  ];
  const meters = [meter(0, 4, 4), meter(1, 4, 4)];

  it('follows tempo changes when placing beats', () => {
    expect(secondsAt(steps, 0, 4, 1, 1)).toBe(2);
    expect(secondsAt(steps, 0, 4, 1, 1.25)).toBe(3);
    expect(secondsAt(steps, 0, 4, 1, 1.75)).toBe(5);
  });

  it('puts metronome clicks on the beats in step with the notes', () => {
    const seg = segment(steps, 0, 4, 'both', 1, { meters, metronome: true });
    expect(ats(seg.clicks)).toEqual([0, 0.5, 1, 1.5, 2, 3, 4, 5]);
    expect(accents(seg.clicks)).toEqual([1, 0, 0, 0, 1, 0, 0, 0]);
    expect(seg.cues.map((c) => c.at)).toEqual([0, 1, 2, 4]);
  });

  it('scales clicks with the speed', () => {
    const seg = segment(steps, 0, 4, 'both', 0.5, { meters, metronome: true });
    expect(ats(seg.clicks).slice(0, 3)).toEqual([0, 1, 2]);
  });

  it('has no clicks unless asked', () => {
    expect(segment(steps, 0, 4, 'both', 1, { meters }).clicks).toEqual([]);
    expect(segment(steps, 0, 4, 'both', 1).clicks).toEqual([]);
  });

  it('shifts the whole segment by one measure when counting in', () => {
    const plain = segment(steps, 0, 4, 'both', 1, { meters });
    const counted = segment(steps, 0, 4, 'both', 1, { meters, countIn: true });
    expect(ats(counted.clicks)).toEqual([0, 0.5, 1, 1.5]);
    expect(accents(counted.clicks)).toEqual([1, 0, 0, 0]);
    expect(counted.cues[0].at).toBe(2);
    expect(counted.cues.map((c) => c.at)).toEqual(plain.cues.map((c) => c.at + 2));
    expect(counted.end).toBe(plain.end + 2);
  });

  it('counts in at the speed and meter of the starting measure', () => {
    const waltz = [meter(0, 3, 4), meter(0.75, 3, 4)];
    const ws: Step[] = [{ notes: [note(60)], measure: 0, time: 0, bpm: 60 }];
    const counted = segment(ws, 0, 1, 'both', 0.5, { meters: waltz, countIn: true });
    expect(ats(counted.clicks)).toEqual([0, 2, 4]);
    expect(counted.cues[0].at).toBe(6);
  });

  it('counts a full measure and then the beats before a pickup', () => {
    const pickup = [meter(0, 4, 4, 0.25), meter(0.25, 4, 4)];
    const ps: Step[] = [
      { notes: [note(60)], measure: 0, time: 0, bpm: 120 },
      { notes: [note(62)], measure: 1, time: 0.25, bpm: 120 }
    ];
    expect(ats(countInBeats(pickup[0], 0))).toEqual([-1.75, -1.5, -1.25, -1, -0.75, -0.5, -0.25]);
    const seg = segment(ps, 0, 2, 'both', 1, { meters: pickup, countIn: true, metronome: true });
    expect(ats(seg.clicks)).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5]);
    expect(accents(seg.clicks)).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
    expect(seg.cues[0].at).toBe(3.5);
  });

  it('keeps the beat when counting in from the middle of a measure', () => {
    const offbeat: Step[] = [
      { notes: [note(60, 0.125)], measure: 0, time: 0, bpm: 120 },
      { notes: [note(62, 0.125)], measure: 0, time: 0.125, bpm: 120 },
      { notes: [note(64)], measure: 0, time: 0.25, bpm: 120 }
    ];
    const seg = segment(offbeat, 1, 3, 'both', 1, { meters: [meter(0, 4, 4)], countIn: true, metronome: true });
    expect(ats(seg.clicks)).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]);
    expect(accents(seg.clicks)).toEqual([1, 0, 0, 0, 1, 0, 0, 0]);
    expect(seg.cues.map((c) => c.at)).toEqual([2.25, 2.5]);
  });

  it('keeps metronome clicks after the count-in', () => {
    const seg = segment(steps, 0, 4, 'both', 1, { meters, countIn: true, metronome: true });
    expect(ats(seg.clicks).slice(0, 8)).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]);
    expect(accents(seg.clicks).slice(0, 6)).toEqual([1, 0, 0, 0, 1, 0]);
  });

  it('repeats the beats on a loop segment without a count-in', () => {
    const loop = segment(steps, 0, 4, 'both', 1, { meters, metronome: true });
    expect(loop.clicks[0]).toEqual({ at: 0, accent: true });
    expect(loop.cues[0].at).toBe(0);
  });

  it('starts clicking from the first note when playback begins mid-measure', () => {
    const seg = segment(steps, 1, 4, 'both', 1, { meters, metronome: true });
    expect(ats(seg.clicks)[0]).toBe(0);
    expect(seg.clicks[0].accent).toBe(false);
    expect(seg.clicks.filter((c) => c.accent)).toHaveLength(1);
  });

  it('lasts until the end of the closing measure even when its last note is shorter', () => {
    const short: Step[] = [
      { notes: [note(60, 0.25)], measure: 0, time: 0, bpm: 120 },
      { notes: [], measure: 0, time: 0.25, bpm: 120 }
    ];
    const seg = segment(short, 0, 2, 'both', 1, { meters: [meter(0, 4, 4)], metronome: true });
    expect(seg.end).toBe(2);
    expect(ats(seg.clicks)).toEqual([0, 0.5, 1, 1.5]);
    expect(segment(short, 0, 2, 'both', 1).end).toBe(0.5);
  });

  it('can drop the notes and keep the timeline and clicks', () => {
    const seg = segment(steps, 0, 4, 'both', 1, { meters, metronome: true, notes: false });
    expect(seg.cues.every((c) => c.notes.length === 0)).toBe(true);
    expect(seg.cues).toHaveLength(4);
    expect(seg.clicks.length).toBeGreaterThan(0);
  });
});

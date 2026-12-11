import { describe, expect, it } from 'vitest';
import type { Step } from '../src/lib/follower';
import { segment } from '../src/lib/playback';
import { TempoJudge, judgeWindow } from '../src/lib/tempojudge';

const R = (midi: number) => ({ midi, hand: 'right' as const, length: 0.25 });
const L = (midi: number) => ({ midi, hand: 'left' as const, length: 0.25 });

/** 120 bpm, quarter notes: one step every 0.5 s. 4/4 measures of four steps. */
const steps: Step[] = [
  { notes: [R(60), L(48)], measure: 0, time: 0, bpm: 120 },
  { notes: [R(62)], measure: 0, time: 0.25, bpm: 120 },
  { notes: [R(64)], measure: 0, time: 0.5, bpm: 120 },
  { notes: [R(65)], measure: 0, time: 0.75, bpm: 120 },
  { notes: [R(67)], measure: 1, time: 1, bpm: 120 },
  { notes: [R(69)], measure: 1, time: 1.25, bpm: 120 },
  { notes: [R(71)], measure: 1, time: 1.5, bpm: 120 },
  { notes: [R(72)], measure: 1, time: 1.75, bpm: 120 }
];
const meters = [
  { start: 0, length: 1, beats: 4, unit: 0.25 },
  { start: 1, length: 1, beats: 4, unit: 0.25 }
];

const WINDOW = judgeWindow(120, 1);
const LEAD = 2;

function judge(hand: 'both' | 'right' | 'left' = 'both', loop = false, from = 0, to = steps.length, speed = 1): TempoJudge {
  const options = { meters, notes: false };
  const first = segment(steps, from, to, hand, speed, { ...options, countIn: true });
  const again = loop ? segment(steps, from, to, hand, speed, options) : null;
  return new TempoJudge(steps, first, hand, speed, again);
}

const at = (step: number) => LEAD + step * 0.5;

describe('tempo judge', () => {
  it('has a window of a quarter beat with a floor', () => {
    expect(WINDOW).toBeCloseTo(0.125);
    expect(judgeWindow(200, 1)).toBeCloseTo(0.12);
    expect(judgeWindow(120, 0.5)).toBeCloseTo(0.25);
  });

  it('accepts a note played on time', () => {
    const j = judge('right');
    expect(j.noteOn(60, at(0))).toEqual({ kind: 'hit', step: 0, complete: true });
    expect(j.hits).toBe(1);
  });

  it('accepts early and late notes inside the window and refuses outside it', () => {
    const j = judge('right');
    expect(j.noteOn(60, at(0) - WINDOW + 0.01).kind).toBe('hit');
    expect(j.noteOn(62, at(1) + WINDOW - 0.01).kind).toBe('hit');
    expect(j.noteOn(64, at(2) + WINDOW + 0.05).kind).toBe('wrong');
    expect(j.hits).toBe(2);
    expect(j.wrongs).toBe(1);
  });

  it('counts a note that matches nothing as a wrong note of the measure at that time', () => {
    const j = judge('right');
    expect(j.noteOn(61, at(5))).toEqual({ kind: 'wrong', measure: 1 });
    expect(j.errors.get(1)).toBe(1);
  });

  it('judges each note of a chord separately', () => {
    const j = judge('both');
    expect(j.noteOn(60, at(0))).toEqual({ kind: 'hit', step: 0, complete: false });
    j.advance(at(0) + 0.2);
    expect(j.misses).toBe(1);
    expect(j.verdict(0, at(0) + 0.2)).toBe('miss');
  });

  it('completes a chord when every note was hit', () => {
    const j = judge('both');
    j.noteOn(60, at(0));
    expect(j.noteOn(48, at(0) + 0.02)).toEqual({ kind: 'hit', step: 0, complete: true });
    expect(j.verdict(0, at(0) + 0.05)).toBe('ok');
  });

  it('marks notes as missed only after their window has passed', () => {
    const j = judge('right');
    j.advance(at(0) + WINDOW - 0.01);
    expect(j.misses).toBe(0);
    j.advance(at(0) + WINDOW + 0.01);
    expect(j.misses).toBe(1);
    expect(j.verdict(0, at(0) + 0.2)).toBe('miss');
    expect(j.verdict(3, at(0) + 1)).toBeNull();
  });

  it('keeps per-measure error counts and ranks the worst measures', () => {
    const j = judge('right');
    j.noteOn(60, at(0));
    j.noteOn(62, at(1));
    j.noteOn(64, at(2));
    j.noteOn(65, at(3));
    j.noteOn(1, at(4) + 0.01);
    j.noteOn(2, at(5) + 0.01);
    j.advance(at(8));
    expect(j.hits).toBe(4);
    expect(j.misses).toBe(4);
    expect(j.wrongs).toBe(2);
    expect(j.worstMeasures()).toEqual([{ measure: 1, errors: 6 }]);
    expect(j.judged).toBe(8);
  });

  it('ignores notes played during the count-in', () => {
    const j = judge('right');
    expect(j.noteOn(99, 0.5)).toEqual({ kind: 'ignored' });
    expect(j.noteOn(60, 1)).toEqual({ kind: 'ignored' });
    expect(j.wrongs).toBe(0);
    expect(j.hits).toBe(0);
  });

  it('only expects the notes of the selected hand', () => {
    const left = judge('left');
    expect(left.noteOn(48, at(0)).kind).toBe('hit');
    expect(left.noteOn(62, at(0) + 0.05).kind).toBe('wrong');
    left.advance(at(8));
    expect(left.judged).toBe(1);
    const right = judge('right');
    expect(right.noteOn(48, at(0)).kind).toBe('wrong');
  });

  it('judges a second pass of a loop against the repeated timeline', () => {
    const j = judge('right', true, 0, 4);
    const length = 2;
    for (let i = 0; i < 4; i++) expect(j.noteOn([60, 62, 64, 65][i], at(i)).kind).toBe('hit');
    expect(j.noteOn(60, LEAD + length).kind).toBe('hit');
    expect(j.noteOn(62, LEAD + length + 0.5).kind).toBe('hit');
    j.advance(LEAD + length * 2);
    expect(j.hits).toBe(6);
    expect(j.misses).toBe(2);
    expect(j.errors.get(0)).toBe(2);
  });

  it('accepts the first note of the next loop pass played early at a slow speed', () => {
    const j = judge('right', true, 0, 4, 0.5);
    const firstPassEnd = (LEAD + 2) * 2;
    expect(judgeWindow(120, 0.5)).toBeGreaterThan(0.2);
    expect(j.noteOn(60, firstPassEnd - 0.2)).toEqual({ kind: 'hit', step: 0, complete: true });
    expect(j.wrongs).toBe(0);
  });

  it('does not count stray notes after a finished single pass', () => {
    const j = judge('right', false, 0, 4);
    expect(j.noteOn(60, at(40)).kind).toBe('ignored');
    expect(j.wrongs).toBe(0);
  });
});

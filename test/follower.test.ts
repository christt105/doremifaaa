import { describe, expect, it } from 'vitest';
import { Follower, type Step } from '../src/lib/follower';

const R = (midi: number) => ({ midi, hand: 'right' as const, length: 0.25 });
const L = (midi: number) => ({ midi, hand: 'left' as const, length: 0.25 });

const steps: Step[] = [
  { notes: [R(64), L(48)], measure: 0, time: 0, bpm: 100 },
  { notes: [R(65)], measure: 0, time: 0.25, bpm: 100 },
  { notes: [], measure: 0, time: 0.5, bpm: 100 },
  { notes: [R(67), R(72), L(43)], measure: 1, time: 1, bpm: 100 },
  { notes: [L(45)], measure: 1, time: 1.25, bpm: 100 },
  { notes: [R(60)], measure: 2, time: 2, bpm: 100 }
];

describe('score follower', () => {
  it('waits for every note of a chord before advancing', () => {
    const f = new Follower(steps);
    expect(f.noteOn(64, 0).kind).toBe('partial');
    expect(f.noteOn(48, 10)).toEqual({ kind: 'advance', from: 0, to: 1 });
  });

  it('skips steps with nothing to play', () => {
    const f = new Follower(steps);
    f.noteOn(64, 0);
    f.noteOn(48, 0);
    expect(f.noteOn(65, 1000)).toEqual({ kind: 'advance', from: 1, to: 3 });
  });

  it('counts wrong notes per measure but ignores a rolled chord tail', () => {
    const f = new Follower(steps);
    f.noteOn(64, 0);
    f.noteOn(48, 0);
    expect(f.noteOn(64, 50).kind).toBe('ignored');
    expect(f.noteOn(70, 500)).toEqual({ kind: 'wrong', midi: 70, measure: 0 });
    expect(f.errors.get(0)).toBe(1);
    expect(f.index).toBe(1);
  });

  it('filters by hand', () => {
    const f = new Follower(steps, 'right');
    f.noteOn(64, 0);
    f.noteOn(65, 1000);
    f.noteOn(67, 2000);
    expect(f.noteOn(72, 2010)).toEqual({ kind: 'advance', from: 3, to: 5 });
    const left = new Follower(steps, 'left');
    expect(left.expected).toEqual([48]);
    left.noteOn(48, 0);
    expect(left.index).toBe(3);
  });

  it('loops a measure range', () => {
    const f = new Follower(steps, 'left', { from: 1, to: 1 });
    expect(f.index).toBe(3);
    f.noteOn(43, 0);
    expect(f.noteOn(45, 1000)).toEqual({ kind: 'loop', from: 4, to: 3 });
  });

  it('finishes at the end', () => {
    const f = new Follower(steps, 'right');
    [64, 65, 67, 72].forEach((m, i) => f.noteOn(m, i * 1000));
    expect(f.noteOn(60, 9000)).toEqual({ kind: 'done', from: 5 });
    expect(f.noteOn(60, 10000).kind).toBe('ignored');
    f.restart();
    expect(f.index).toBe(0);
  });

  it('clears the mistakes when starting over', () => {
    const f = new Follower(steps);
    f.noteOn(1, 0);
    expect(f.wrongTotal).toBe(1);
    f.restart();
    expect(f.wrongTotal).toBe(0);
    expect(f.worstMeasures()).toEqual([]);
  });

  it('reports the worst measures', () => {
    const f = new Follower(steps);
    f.noteOn(1, 0);
    f.noteOn(64, 0);
    f.noteOn(48, 0);
    f.noteOn(65, 1000);
    f.noteOn(2, 2000);
    f.noteOn(3, 2100);
    expect(f.worstMeasures()).toEqual([
      { measure: 1, errors: 2 },
      { measure: 0, errors: 1 }
    ]);
  });
});

describe('seek to a measure', () => {
  it('moves to the first playable step of the measure', () => {
    const f = new Follower(steps);
    expect(f.seekMeasure(1)).toBe(3);
    expect(f.index).toBe(3);
    expect(f.noteOn(67, 0).kind).toBe('partial');
    expect(f.seekMeasure(2)).toBe(5);
    expect(f.got.size).toBe(0);
  });

  it('respects the hand and skips measures with nothing for it', () => {
    const f = new Follower(steps, 'right');
    expect(f.seekMeasure(1)).toBe(3);
    const g = new Follower([...steps.slice(0, 3), { notes: [L(40)], measure: 1, time: 1, bpm: 100 }, ...steps.slice(5)], 'right');
    expect(g.seekMeasure(1)).toBe(4);
    expect(g.measure).toBe(2);
  });

  it('does nothing when no step is playable from the measure', () => {
    const f = new Follower(steps, 'left');
    f.seekMeasure(1);
    expect(f.seekMeasure(2)).toBe(-1);
    expect(f.index).toBe(3);
    expect(f.seekMeasure(9)).toBe(-1);
  });

  it('continues after the piece is done and keeps the error counts', () => {
    const f = new Follower(steps);
    f.noteOn(99, 0);
    f.index = 5;
    f.noteOn(60, 1000);
    expect(f.done).toBe(true);
    expect(f.seekMeasure(0)).toBe(0);
    expect(f.done).toBe(false);
    expect(f.wrongTotal).toBe(1);
    expect(f.noteOn(64, 2000).kind).toBe('partial');
  });

  it('keeps a loop that contains the measure and drops one that does not', () => {
    const f = new Follower(steps, 'both', { from: 0, to: 1 });
    f.seekMeasure(1);
    expect(f.loop).toEqual({ from: 0, to: 1 });
    f.seekMeasure(2);
    expect(f.loop).toBeNull();
    expect(f.index).toBe(5);
  });
});

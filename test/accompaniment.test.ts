import { describe, expect, it } from 'vitest';
import { Accompanist } from '../src/lib/accompanist';
import { Follower, hasHandNotes, otherHand, type Hand, type Step } from '../src/lib/follower';
import type { NoteScheduler } from '../src/lib/notescheduler';
import { segment } from '../src/lib/playback';
import { TempoRun } from '../src/lib/temporun';

const R = (midi: number, length = 0.25) => ({ midi, hand: 'right' as const, length });
const L = (midi: number, length = 0.25) => ({ midi, hand: 'left' as const, length });
const A = (midi: number, length = 0.25) => ({ midi, hand: 'any' as const, length });

/** 120 bpm, a step every quarter note (0.5 s at full speed). Steps 0, 3 and 7 are left hand only, step 6 belongs to a single-staff part. */
const steps: Step[] = [
  { notes: [L(48)], measure: 0, time: 0, bpm: 120 },
  { notes: [R(60), L(50, 0.5)], measure: 0, time: 0.25, bpm: 120 },
  { notes: [R(62)], measure: 0, time: 0.5, bpm: 120 },
  { notes: [L(53)], measure: 0, time: 0.75, bpm: 120 },
  { notes: [R(64), L(55)], measure: 1, time: 1, bpm: 120 },
  { notes: [R(65)], measure: 1, time: 1.25, bpm: 120 },
  { notes: [A(70)], measure: 1, time: 1.5, bpm: 120 },
  { notes: [L(57)], measure: 1, time: 1.75, bpm: 120 }
];
const meters = [
  { start: 0, length: 1, beats: 4, unit: 0.25 },
  { start: 1, length: 1, beats: 4, unit: 0.25 }
];

const NOW = 10;

function fakeScheduler() {
  const fake = {
    notes: [] as { midi: number; at: number; duration: number }[],
    drops: 0,
    now: () => NOW,
    schedule: (midi: number, at: number, duration: number) => void fake.notes.push({ midi, at: at - NOW, duration }),
    dropPending: () => void fake.drops++
  } satisfies NoteScheduler & Record<string, unknown>;
  return fake;
}

function setup(hand: Hand = 'right', speed = 1, loop: { from: number; to: number } | null = null) {
  const scheduler = fakeScheduler();
  const follower = new Follower(steps, hand, loop);
  const accompanist = new Accompanist(steps, hand, speed, scheduler, meters);
  const play = (midi: number) => {
    const ev = follower.noteOn(midi, 0);
    accompanist.follow(ev, follower.bounds());
    return ev;
  };
  return { scheduler, follower, play };
}

describe('hand split', () => {
  it('names the hand the user does not play', () => {
    expect(otherHand('right')).toBe('left');
    expect(otherHand('left')).toBe('right');
    expect(otherHand('both')).toBeNull();
  });

  it('only finds notes strictly assigned to a hand', () => {
    expect(hasHandNotes(steps, 'left')).toBe(true);
    const single: Step[] = [{ notes: [A(60), A(64)], measure: 0, time: 0, bpm: 120 }];
    expect(hasHandNotes(single, 'left')).toBe(false);
    expect(hasHandNotes(single, 'right')).toBe(false);
  });

  it('a strict segment leaves out the notes of a single-staff part', () => {
    const loose = segment(steps, 0, steps.length, 'left', 1);
    const strict = segment(steps, 0, steps.length, 'left', 1, { strict: true });
    expect(loose.cues[6].notes.map((n) => n.midi)).toEqual([70]);
    expect(strict.cues[6].notes).toEqual([]);
    expect(strict.cues.flatMap((c) => c.notes.map((n) => n.midi))).toEqual([48, 50, 53, 55, 57]);
    expect(strict.cues.map((c) => c.at)).toEqual(loose.cues.map((c) => c.at));
  });
});

describe('wait mode accompaniment', () => {
  it('sounds the other hand of the completed step right away with its duration', () => {
    const { scheduler, play } = setup();
    expect(play(60)).toEqual({ kind: 'advance', from: 1, to: 2 });
    expect(scheduler.notes).toEqual([{ midi: 50, at: 0, duration: 1 }]);
  });

  it('also sounds the steps only the other hand plays, at their offsets', () => {
    const { scheduler, play } = setup();
    play(60);
    scheduler.notes = [];
    expect(play(62)).toEqual({ kind: 'advance', from: 2, to: 4 });
    expect(scheduler.notes).toEqual([{ midi: 53, at: 0.5, duration: 0.5 }]);
  });

  it('stretches offsets and durations with the speed', () => {
    const { scheduler, play } = setup('right', 0.5);
    play(60);
    expect(scheduler.notes).toEqual([{ midi: 50, at: 0, duration: 2 }]);
    scheduler.notes = [];
    play(62);
    expect(scheduler.notes).toEqual([{ midi: 53, at: 1, duration: 1 }]);
  });

  it('plays the tail of the piece when it is done, without single-staff notes', () => {
    const { scheduler, play } = setup();
    [60, 62, 64, 65].forEach(play);
    scheduler.notes = [];
    expect(play(70)).toEqual({ kind: 'done', from: 6 });
    expect(scheduler.notes).toEqual([{ midi: 57, at: 0.5, duration: 0.5 }]);
  });

  it('wraps around a loop: the end of the loop, then the other-hand steps before the first one to play', () => {
    const { scheduler, play } = setup('right', 1, { from: 0, to: 0 });
    play(60);
    scheduler.notes = [];
    expect(play(62)).toEqual({ kind: 'loop', from: 2, to: 1 });
    expect(scheduler.notes).toEqual([
      { midi: 53, at: 0.5, duration: 0.5 },
      { midi: 48, at: 1, duration: 0.5 }
    ]);
  });

  it('drops pending notes before each schedule and stays quiet on wrong or partial notes', () => {
    const { scheduler, play } = setup();
    expect(play(61).kind).toBe('wrong');
    expect(scheduler.notes).toEqual([]);
    expect(scheduler.drops).toBe(0);
    play(60);
    play(62);
    expect(scheduler.drops).toBe(2);
  });

  it('waits for a chord to be complete', () => {
    const chord: Step[] = [
      { notes: [R(60), R(64), L(48)], measure: 0, time: 0, bpm: 120 },
      { notes: [R(62)], measure: 0, time: 0.25, bpm: 120 }
    ];
    const scheduler = fakeScheduler();
    const follower = new Follower(chord, 'right');
    const accompanist = new Accompanist(chord, 'right', 1, scheduler);
    const ev = follower.noteOn(60, 0);
    expect(ev.kind).toBe('partial');
    accompanist.follow(ev, follower.bounds());
    expect(scheduler.notes).toEqual([]);
    accompanist.follow(follower.noteOn(64, 0), follower.bounds());
    expect(scheduler.notes).toEqual([{ midi: 48, at: 0, duration: 0.5 }]);
  });

  it('plays the right hand when the user plays the left, and nothing when they play both', () => {
    const left = setup('left');
    expect(left.play(48)).toEqual({ kind: 'advance', from: 0, to: 1 });
    expect(left.scheduler.notes).toEqual([]);
    left.play(50);
    expect(left.scheduler.notes).toEqual([
      { midi: 60, at: 0, duration: 0.5 },
      { midi: 62, at: 0.5, duration: 0.5 }
    ]);
    const both = setup('both');
    both.play(48);
    both.play(60);
    both.play(50);
    expect(both.scheduler.notes).toEqual([]);
    expect(both.scheduler.drops).toBe(0);
  });
});

describe('tempo run accompaniment', () => {
  const config = { steps, from: 0, to: steps.length, hand: 'right' as const, speed: 1, meters, metronome: false, loop: false };
  const LEAD = 2;

  it('carries only the other hand on the timeline while the judge expects the selected hand', () => {
    const run = new TempoRun({ ...config, accompany: true });
    const sounded = run.first.cues.flatMap((c) => c.notes.map((n) => ({ midi: n.midi, at: c.at })));
    expect(sounded).toEqual([
      { midi: 48, at: LEAD },
      { midi: 50, at: LEAD + 0.5 },
      { midi: 53, at: LEAD + 1.5 },
      { midi: 55, at: LEAD + 2 },
      { midi: 57, at: LEAD + 3.5 }
    ]);
    expect(run.judge.noteOn(60, LEAD + 0.5)).toMatchObject({ kind: 'hit', step: 1 });
    expect(run.judge.noteOn(50, LEAD + 0.5)).toMatchObject({ kind: 'wrong' });
    expect(run.judge.noteOn(70, LEAD + 3)).toMatchObject({ kind: 'hit', step: 6 });
  });

  it('keeps the timeline silent without accompaniment', () => {
    const run = new TempoRun(config);
    expect(run.first.cues.every((c) => c.notes.length === 0)).toBe(true);
    expect(run.first.cues.map((c) => c.at)).toEqual(new TempoRun({ ...config, accompany: true }).first.cues.map((c) => c.at));
  });

  it('repeats the accompaniment on every loop pass', () => {
    const run = new TempoRun({ ...config, from: 0, to: 4, loop: true, accompany: true });
    expect(run.again?.cues.flatMap((c) => c.notes.map((n) => n.midi))).toEqual([48, 50, 53]);
    expect(run.again?.end).toBe(2);
  });

  it('plays the right hand for a left-hand run', () => {
    const run = new TempoRun({ ...config, hand: 'left', accompany: true });
    expect(run.first.cues.flatMap((c) => c.notes.map((n) => n.midi))).toEqual([60, 62, 64, 65]);
  });
});

import type { Hand, Step } from './follower';
import type { MeasureMeter } from './meter';
import { segment, type Segment } from './playback';
import { TempoJudge } from './tempojudge';

export interface TempoRunConfig {
  steps: Step[];
  from: number;
  to: number;
  hand: Hand;
  speed: number;
  meters: MeasureMeter[];
  metronome: boolean;
  loop: boolean;
}

/**
 * A tempo run over a range of steps: the timeline to play (count-in first, then repeats when looping) and the judge that scores the user against it.
 * The segments carry no notes, so playing them only drives the cursor and the clicks.
 */
export class TempoRun {
  readonly first: Segment;
  readonly again: Segment | null;
  readonly judge: TempoJudge;
  lastStep = -1;

  constructor(config: TempoRunConfig) {
    const { steps, from, to, hand, speed, meters, metronome } = config;
    const options = { meters, metronome, notes: false };
    this.first = segment(steps, from, to, hand, speed, { ...options, countIn: true });
    this.again = config.loop ? segment(steps, from, to, hand, speed, options) : null;
    this.judge = new TempoJudge(steps, this.first, hand, speed, this.again);
  }
}

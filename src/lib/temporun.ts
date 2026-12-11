import { otherHand, type Hand, type Step } from './follower';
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
  /** Sound the hand the user does not play along the timeline. */
  accompany?: boolean;
}

/**
 * A tempo run over a range of steps: the timeline to play (count-in first, then repeats when looping) and the judge that scores the user against it.
 * The segments carry no notes, so playing them only drives the cursor and the clicks, unless the run accompanies the user: then they carry
 * the notes of the other hand only, while the judge still expects the user's hand.
 */
export class TempoRun {
  readonly first: Segment;
  readonly again: Segment | null;
  readonly judge: TempoJudge;
  lastStep = -1;

  constructor(config: TempoRunConfig) {
    const { steps, from, to, hand, speed, meters, metronome } = config;
    const other = config.accompany ? otherHand(hand) : null;
    const sound = other ?? hand;
    const options = { meters, metronome, notes: other !== null, strict: true };
    this.first = segment(steps, from, to, sound, speed, { ...options, countIn: true });
    this.again = config.loop ? segment(steps, from, to, sound, speed, options) : null;
    this.judge = new TempoJudge(steps, this.first, hand, speed, this.again);
  }
}

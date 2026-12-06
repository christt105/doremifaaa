import { otherHand, type FollowEvent, type Hand, type Step } from './follower';
import type { MeasureMeter } from './meter';
import type { NoteScheduler } from './notescheduler';
import { segment } from './playback';
import * as synth from './synth';

/** The synth as a note scheduler on the audio clock. */
export const synthScheduler: NoteScheduler = {
  now: () => synth.audioContext().currentTime,
  schedule: (midi, at, duration) => synth.schedule(midi, at, duration),
  dropPending: () => synth.dropPending()
};

/**
 * Plays the hand the user does not play while they follow the score in wait mode. Each completed step sounds the other hand's notes from
 * that step up to the next step the user has to play, at their musical offsets and durations, so steps only the other hand plays are heard.
 */
export class Accompanist {
  constructor(
    private readonly steps: Step[],
    private readonly hand: Hand,
    private readonly speed: number,
    private readonly scheduler: NoteScheduler,
    private readonly meters: MeasureMeter[] = []
  ) {}

  /** Schedules the accompaniment for a follower event. `bounds` are the follower's step bounds, used to wrap around a loop. */
  follow(event: FollowEvent, bounds: { from: number; to: number }): void {
    if (event.kind === 'advance') this.play([[event.from, event.to]]);
    else if (event.kind === 'done') this.play([[event.from, bounds.to]]);
    else if (event.kind === 'loop')
      this.play([
        [event.from, bounds.to],
        [bounds.from, event.to]
      ]);
  }

  private play(ranges: [number, number][]): void {
    const other = otherHand(this.hand);
    if (!other) return;
    this.scheduler.dropPending();
    let offset = this.scheduler.now();
    for (const [from, to] of ranges) {
      if (from >= to) continue;
      const seg = segment(this.steps, from, to, other, this.speed, { strict: true, meters: this.meters });
      for (const cue of seg.cues) for (const n of cue.notes) this.scheduler.schedule(n.midi, offset + cue.at, n.duration);
      offset += seg.end;
    }
  }
}

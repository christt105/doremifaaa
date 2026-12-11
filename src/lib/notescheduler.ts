/** Where accompaniment notes go: the synth in the app, a recorder in tests. Times are seconds on the audio clock. */
export interface NoteScheduler {
  now(): number;
  schedule(midi: number, at: number, duration: number): void;
  /** Drops notes scheduled earlier that have not started yet. */
  dropPending(): void;
}

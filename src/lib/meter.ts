/** Time signature and span of one measure. `start` and `length` are in whole notes, `unit` is the beat length in whole notes (1/denominator). */
export interface MeasureMeter {
  start: number;
  length: number;
  beats: number;
  unit: number;
}

/** A recorded piano note to play for a MIDI note and the playback rate that transposes it there. */
export interface NearestSample {
  midi: number;
  name: string;
  rate: number;
}

const FIRST = 21;
const LAST = 108;
const STEP = 3;
const NAMES = ['C', 'Cs', 'D', 'Ds', 'E', 'F', 'Fs', 'G', 'Gs', 'A', 'As', 'B'];

/** MIDI numbers of the bundled samples: one every 3 semitones from A0 to C8. */
export const SAMPLE_MIDIS: readonly number[] = Array.from({ length: (LAST - FIRST) / STEP + 1 }, (_, i) => FIRST + i * STEP);

/** File name of a note without extension, with sharps written as `s` (60 is `C4`, 63 is `Ds4`). */
export function sampleName(midi: number): string {
  return `${NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

/** The closest bundled sample, clamped to A0..C8, and the rate that shifts it to the requested pitch. */
export function nearestSample(midi: number): NearestSample {
  const index = Math.min(SAMPLE_MIDIS.length - 1, Math.max(0, Math.round((midi - FIRST) / STEP)));
  const sample = SAMPLE_MIDIS[index];
  return { midi: sample, name: sampleName(sample), rate: 2 ** ((midi - sample) / 12) };
}

/** The decoded sample for a note and its playback rate, or null while that sample is not loaded. */
export function pickSample<T>(midi: number, buffers: ReadonlyMap<string, T>): { buffer: T; rate: number } | null {
  const { name, rate } = nearestSample(midi);
  const buffer = buffers.get(name);
  return buffer === undefined ? null : { buffer, rate };
}

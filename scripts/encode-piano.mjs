/**
 * Encodes the bundled piano samples in public/piano from the Salamander Grand Piano V3 originals.
 *
 * Source: Salamander Grand Piano V3 by Alexander Holm, CC BY 3.0
 * (https://github.com/sfzinstruments/SalamanderGrandPiano), 48 kHz / 24-bit FLAC, velocity layer v8.
 * Notes: one every 3 semitones from A0 to C8 (A0, C1, D#1, F#1, A1, ... C8), files named like `A0v8.flac`, `Ds1v8.flac`.
 * Each note: leading silence below -60 dBFS trimmed (1 ms kept), cut to 6 s with a fade-out from 4.5 s, mono, 44.1 kHz, MP3 48 kbps.
 * The mono downmix is gained back to the RMS level of the stereo original, because the spaced microphones partly cancel when
 * summed (up to 8 dB on C5); otherwise the relative loudness is left as recorded. Requires ffmpeg with libmp3lame (development only).
 *
 * Usage: node scripts/encode-piano.mjs <folder with the FLAC files> [output folder, default public/piano]
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const [source, out = 'public/piano'] = process.argv.slice(2);
if (!source) {
  console.error('usage: node scripts/encode-piano.mjs <source folder> [output folder]');
  process.exit(1);
}

const names = ['A0'];
for (let octave = 1; octave <= 7; octave++) names.push(`C${octave}`, `Ds${octave}`, `Fs${octave}`, `A${octave}`);
names.push('C8');

const trim = 'silenceremove=start_periods=1:start_threshold=-60dB:detection=peak:start_silence=0.001,atrim=duration=6';
const mono = 'pan=mono|c0=0.5*c0+0.5*c1';

function rms(input, filter) {
  const run = spawnSync('ffmpeg', ['-nostats', '-i', input, '-af', `${filter},astats=measure_perchannel=none:measure_overall=RMS_level`, '-f', 'null', '-'], { encoding: 'utf8' });
  const match = /Overall\s*\n.*RMS level dB: (-?[\d.]+)/.exec(run.stderr);
  if (run.status !== 0 || !match) {
    console.error(`could not measure ${input}`);
    process.exit(1);
  }
  return Number(match[1]);
}

mkdirSync(out, { recursive: true });
let total = 0;
for (const name of names) {
  const input = join(source, `${name}v8.flac`);
  if (!existsSync(input)) {
    console.error(`missing ${input}`);
    process.exit(1);
  }
  const output = join(out, `${name}.mp3`);
  const gain = (rms(input, trim) - rms(input, `${trim},${mono}`)).toFixed(2);
  const filter = `${trim},${mono},volume=${gain}dB,afade=t=out:st=4.5:d=1.5`;
  const args = ['-v', 'error', '-y', '-i', input, '-af', filter, '-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '48k', '-map_metadata', '-1', output];
  const run = spawnSync('ffmpeg', args, { stdio: 'inherit' });
  if (run.status !== 0) {
    console.error(`ffmpeg failed on ${input}`);
    process.exit(1);
  }
  total += statSync(output).size;
  console.log(`${name}: downmix gain ${gain} dB`);
}
console.log(`${names.length} samples, ${total} bytes in ${out}`);

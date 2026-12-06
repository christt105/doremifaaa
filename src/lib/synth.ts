import { Sampler } from './sampler';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
interface Voice {
  gain: GainNode;
  sources: AudioScheduledSourceNode[];
  at: number;
  length: number;
}

const SYNTH_LENGTH = 3.5;
const SAMPLE_GAIN = 2;

const voices = new Map<number, Voice>();
const scheduled = new Set<Voice>();
const sampler = new Sampler(import.meta.env.BASE_URL);

function audio(): { ctx: AudioContext; master: GainNode } {
  if (!ctx || !master) {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = 0.35;
    const comp = ctx.createDynamicsCompressor();
    master.connect(comp).connect(ctx.destination);
  }
  if (ctx.state === 'suspended') void ctx.resume();
  void sampler.load(ctx);
  return { ctx, master };
}

export function audioContext(): AudioContext {
  return audio().ctx;
}

function freq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function voice(midi: number, velocity: number, t: number, stopAt = Infinity): Voice {
  const hit = sampler.pick(midi);
  return hit ? sampleVoice(hit.buffer, hit.rate, velocity, t, stopAt) : synthVoice(midi, velocity, t, Math.min(stopAt, t + SYNTH_LENGTH + 0.1));
}

function sampleVoice(buffer: AudioBuffer, rate: number, velocity: number, t: number, stopAt: number): Voice {
  const { ctx, master } = audio();
  const source = ctx.createBufferSource();
  const gain = ctx.createGain();
  source.buffer = buffer;
  source.playbackRate.value = rate;
  gain.gain.setValueAtTime(SAMPLE_GAIN * (0.3 + (velocity / 127) * 0.7), t);
  source.connect(gain).connect(master);
  source.start(t);
  const length = buffer.duration / rate;
  if (stopAt < t + length) source.stop(stopAt);
  return { gain, sources: [source], at: t, length };
}

function synthVoice(midi: number, velocity: number, t: number, stopAt: number): Voice {
  const { ctx, master } = audio();
  const gain = ctx.createGain();
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(Math.min(9000, freq(midi) * 6), t);
  filter.frequency.exponentialRampToValueAtTime(Math.max(400, freq(midi) * 2), t + 1.2);
  const peak = 0.12 + (velocity / 127) * 0.3;
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(peak, t + 0.006);
  gain.gain.exponentialRampToValueAtTime(peak * 0.35, t + 0.5);
  gain.gain.exponentialRampToValueAtTime(0.0008, t + SYNTH_LENGTH);
  const sources = [
    { type: 'triangle' as OscillatorType, mult: 1, level: 1 },
    { type: 'sine' as OscillatorType, mult: 2, level: 0.25 },
    { type: 'sine' as OscillatorType, mult: 0.5, level: 0.15 }
  ].map(({ type, mult, level }) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq(midi) * mult;
    g.gain.value = level;
    osc.connect(g).connect(filter);
    osc.start(t);
    osc.stop(stopAt);
    return osc;
  });
  filter.connect(gain).connect(master);
  return { gain, sources, at: t, length: SYNTH_LENGTH };
}

export function noteOn(midi: number, velocity = 90): void {
  noteOff(midi, 0.02);
  const { ctx } = audio();
  voices.set(midi, voice(midi, velocity, ctx.currentTime));
}

export function schedule(midi: number, at: number, duration: number, velocity = 80): void {
  const end = at + Math.max(0.05, duration);
  const v = voice(midi, velocity, at, end + 0.4);
  const g = v.gain.gain;
  if (end < at + v.length) {
    if (typeof g.cancelAndHoldAtTime === 'function') g.cancelAndHoldAtTime(end);
    else g.cancelScheduledValues(end);
    g.setTargetAtTime(0, end, 0.06);
  }
  scheduled.add(v);
  v.sources[0].onended = () => scheduled.delete(v);
}

export function silence(): void {
  if (!ctx) return;
  const now = ctx.currentTime;
  for (const v of scheduled) {
    if (v.at > now) {
      v.gain.disconnect();
      continue;
    }
    const g = v.gain.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(0, now + 0.04);
    setTimeout(() => v.gain.disconnect(), 80);
  }
  scheduled.clear();
  for (const c of pendingClicks) if (c.at > now) c.gain.disconnect();
  pendingClicks.clear();
}

/** Drops scheduled notes that have not started yet and lets the ones already sounding ring on. */
export function dropPending(): void {
  if (!ctx) return;
  const now = ctx.currentTime;
  for (const v of scheduled) {
    if (v.at <= now) continue;
    v.gain.disconnect();
    scheduled.delete(v);
  }
}

export function noteOff(midi: number, release = 0.25): void {
  const voice = voices.get(midi);
  if (!voice || !ctx) return;
  voices.delete(midi);
  const t = ctx.currentTime;
  voice.gain.gain.cancelScheduledValues(t);
  voice.gain.gain.setValueAtTime(Math.max(voice.gain.gain.value, 0.0008), t);
  voice.gain.gain.exponentialRampToValueAtTime(0.0008, t + release);
  voice.sources.forEach((s) => s.stop(t + release + 0.05));
}

const pendingClicks = new Set<{ at: number; gain: GainNode }>();

export function click(accent = false, at?: number): void {
  const { ctx, master } = audio();
  const t = at ?? ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.frequency.value = accent ? 1760 : 1175;
  gain.gain.setValueAtTime(0.5, t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
  osc.connect(gain).connect(master);
  osc.start(t);
  osc.stop(t + 0.07);
  const entry = { at: t, gain };
  pendingClicks.add(entry);
  osc.onended = () => pendingClicks.delete(entry);
}

export function cue(kind: 'ok' | 'bad'): void {
  const { ctx, master } = audio();
  const t = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = kind === 'ok' ? 'sine' : 'square';
  osc.frequency.setValueAtTime(kind === 'ok' ? 1320 : 180, t);
  gain.gain.setValueAtTime(kind === 'ok' ? 0.08 : 0.05, t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
  osc.connect(gain).connect(master);
  osc.start(t);
  osc.stop(t + 0.16);
}

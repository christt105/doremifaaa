import { describe, expect, it } from 'vitest';
import { nearestSample, pickSample, SAMPLE_MIDIS, sampleName } from '../src/lib/pianosamples';
import { Sampler } from '../src/lib/sampler';

const semitones = (rate: number) => 12 * Math.log2(rate);

describe('piano sample table', () => {
  it('has 30 notes every 3 semitones from A0 to C8', () => {
    expect(SAMPLE_MIDIS).toHaveLength(30);
    expect(SAMPLE_MIDIS[0]).toBe(21);
    expect(SAMPLE_MIDIS[29]).toBe(108);
    expect(SAMPLE_MIDIS.every((m, i) => i === 0 || m - SAMPLE_MIDIS[i - 1] === 3)).toBe(true);
  });

  it('names the files like the encoded samples', () => {
    expect(SAMPLE_MIDIS.slice(0, 5).map(sampleName)).toEqual(['A0', 'C1', 'Ds1', 'Fs1', 'A1']);
    expect(SAMPLE_MIDIS.slice(-2).map(sampleName)).toEqual(['A7', 'C8']);
    expect(sampleName(60)).toBe('C4');
    expect(new Set(SAMPLE_MIDIS.map(sampleName)).size).toBe(30);
  });
});

describe('nearest sample', () => {
  it('uses the sample itself at rate 1 for a sampled note', () => {
    for (const midi of SAMPLE_MIDIS) expect(nearestSample(midi)).toEqual({ midi, name: sampleName(midi), rate: 1 });
  });

  it('transposes every piano key by at most 1.5 semitones to the right pitch', () => {
    for (let midi = 21; midi <= 108; midi++) {
      const s = nearestSample(midi);
      expect(SAMPLE_MIDIS).toContain(s.midi);
      expect(Math.abs(midi - s.midi)).toBeLessThanOrEqual(1.5);
      expect(s.midi + semitones(s.rate)).toBeCloseTo(midi, 9);
    }
  });

  it('picks the closer neighbour', () => {
    expect(nearestSample(61)).toMatchObject({ name: 'C4', midi: 60 });
    expect(nearestSample(62)).toMatchObject({ name: 'Ds4', midi: 63 });
    expect(semitones(nearestSample(62).rate)).toBeCloseTo(-1, 9);
  });

  it('clamps notes outside the piano to A0 and C8 and still reaches their pitch', () => {
    expect(nearestSample(12)).toMatchObject({ name: 'A0', midi: 21 });
    expect(semitones(nearestSample(12).rate)).toBeCloseTo(-9, 9);
    expect(nearestSample(120)).toMatchObject({ name: 'C8', midi: 108 });
    expect(nearestSample(120).rate).toBeCloseTo(2, 9);
  });
});

describe('sample choice', () => {
  it('returns nothing while the sample is not loaded, so the synth voice plays', () => {
    expect(pickSample(60, new Map())).toBeNull();
    expect(pickSample(62, new Map([['C4', 'c4']]))).toBeNull();
  });

  it('returns the loaded buffer and rate', () => {
    const pick = pickSample(61, new Map([['C4', 'c4']]));
    expect(pick?.buffer).toBe('c4');
    expect(semitones(pick!.rate)).toBeCloseTo(1, 9);
  });
});

describe('sampler', () => {
  const ctx = { decodeAudioData: async (data: ArrayBuffer) => ({ duration: 6, data }) as unknown as AudioBuffer } as BaseAudioContext;
  const ok = () => Promise.resolve(new Response(new ArrayBuffer(4)));

  it('fetches every sample once from the base path and hands them out', async () => {
    const urls: string[] = [];
    const sampler = new Sampler('/base/', (url) => (urls.push(url), ok()));
    expect(sampler.pick(60)).toBeNull();
    const first = sampler.load(ctx);
    expect(sampler.load(ctx)).toBe(first);
    await first;
    await sampler.load(ctx);
    expect(urls).toHaveLength(30);
    expect(urls).toContain('/base/piano/A0.mp3');
    expect(urls).toContain('/base/piano/Ds4.mp3');
    expect(sampler.pick(61)?.buffer.duration).toBe(6);
  });

  it('keeps the synth fallback for failed samples and retries them after a pause', async () => {
    let clock = 0;
    let offline = true;
    const urls: string[] = [];
    const fetcher = (url: string) => {
      urls.push(url);
      if (offline) return Promise.reject(new TypeError('offline'));
      return url.endsWith('C4.mp3') ? Promise.resolve(new Response(null, { status: 404 })) : ok();
    };
    const sampler = new Sampler('/', fetcher, () => clock);
    await sampler.load(ctx);
    expect(sampler.pick(60)).toBeNull();
    offline = false;
    clock = 10_000;
    await sampler.load(ctx);
    expect(urls).toHaveLength(30);
    clock = 31_000;
    await sampler.load(ctx);
    expect(urls).toHaveLength(60);
    expect(sampler.pick(60)).toBeNull();
    expect(sampler.pick(63)).not.toBeNull();
    clock = 62_000;
    await sampler.load(ctx);
    expect(urls.slice(60)).toEqual(['/piano/C4.mp3']);
  });

  it('treats a sample that fails to decode as missing', async () => {
    const broken = { decodeAudioData: () => Promise.reject(new DOMException('bad', 'EncodingError')) } as unknown as BaseAudioContext;
    const sampler = new Sampler('/', ok);
    await sampler.load(broken);
    expect(sampler.pick(60)).toBeNull();
  });
});

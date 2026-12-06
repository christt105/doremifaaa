import { pickSample, SAMPLE_MIDIS, sampleName } from './pianosamples';

const RETRY_MS = 30_000;

/** Fetches and decodes the bundled piano samples in the background and hands them out once they are ready. */
export class Sampler {
  private readonly buffers = new Map<string, AudioBuffer>();
  private pending: Promise<void> | null = null;
  private retryAt = 0;

  constructor(
    private readonly baseUrl: string,
    private readonly fetcher: (url: string) => Promise<Response> = (url) => fetch(url),
    private readonly now: () => number = () => Date.now()
  ) {}

  /** Starts loading the samples that are still missing; failed ones are retried on a later call after a pause. */
  load(ctx: BaseAudioContext): Promise<void> {
    if (this.pending) return this.pending;
    if (this.buffers.size === SAMPLE_MIDIS.length || this.now() < this.retryAt) return Promise.resolve();
    const missing = SAMPLE_MIDIS.map(sampleName).filter((name) => !this.buffers.has(name));
    this.pending = Promise.all(missing.map((name) => this.fetchOne(ctx, name))).then((loaded) => {
      this.pending = null;
      if (loaded.includes(false)) this.retryAt = this.now() + RETRY_MS;
    });
    return this.pending;
  }

  /** The decoded sample and playback rate for a note, or null while its sample is not available. */
  pick(midi: number): { buffer: AudioBuffer; rate: number } | null {
    return pickSample(midi, this.buffers);
  }

  private async fetchOne(ctx: BaseAudioContext, name: string): Promise<boolean> {
    try {
      const res = await this.fetcher(`${this.baseUrl}piano/${name}.mp3`);
      if (!res.ok) return false;
      this.buffers.set(name, await ctx.decodeAudioData(await res.arrayBuffer()));
      return true;
    } catch {
      return false;
    }
  }
}

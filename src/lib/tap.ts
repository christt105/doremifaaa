export interface TapOptions {
  maxDistance: number;
  maxDuration: number;
}

const DEFAULTS: TapOptions = { maxDistance: 10, maxDuration: 500 };

/** Recognises a single-pointer tap and rejects drags, long presses and multi-touch gestures. */
export class TapDetector {
  private start: { id: number; x: number; y: number; time: number } | null = null;
  private poisoned = false;
  private active = new Set<number>();

  constructor(private readonly options: TapOptions = DEFAULTS) {}

  down(id: number, x: number, y: number, time: number, primary = true): void {
    this.active.add(id);
    if (this.active.size > 1 || !primary) {
      this.poisoned = true;
      this.start = null;
      return;
    }
    this.poisoned = false;
    this.start = { id, x, y, time };
  }

  up(id: number, x: number, y: number, time: number): boolean {
    this.active.delete(id);
    const s = this.start;
    if (this.active.size === 0) {
      const ok = !this.poisoned && s !== null && s.id === id && Math.hypot(x - s.x, y - s.y) <= this.options.maxDistance && time - s.time <= this.options.maxDuration;
      this.start = null;
      this.poisoned = false;
      return ok;
    }
    return false;
  }

  cancel(id: number): void {
    this.active.delete(id);
    this.start = null;
    this.poisoned = this.active.size > 0;
  }
}

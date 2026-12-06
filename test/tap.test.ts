import { describe, expect, it } from 'vitest';
import { TapDetector } from '../src/lib/tap';

describe('tap detector', () => {
  it('accepts a quick, short single tap', () => {
    const t = new TapDetector();
    t.down(1, 100, 100, 0);
    expect(t.up(1, 103, 102, 120)).toBe(true);
  });

  it('rejects drags and long presses', () => {
    const t = new TapDetector();
    t.down(1, 100, 100, 0);
    expect(t.up(1, 100, 140, 100)).toBe(false);
    t.down(2, 100, 100, 0);
    expect(t.up(2, 100, 100, 800)).toBe(false);
  });

  it('rejects a second pointer, even after the first lifts', () => {
    const t = new TapDetector();
    t.down(1, 100, 100, 0);
    t.down(2, 150, 100, 20);
    expect(t.up(2, 150, 100, 60)).toBe(false);
    expect(t.up(1, 100, 100, 80)).toBe(false);
    t.down(3, 10, 10, 1000);
    expect(t.up(3, 10, 10, 1050)).toBe(true);
  });

  it('rejects a cancelled gesture', () => {
    const t = new TapDetector();
    t.down(1, 0, 0, 0);
    t.cancel(1);
    expect(t.up(1, 0, 0, 10)).toBe(false);
  });
});

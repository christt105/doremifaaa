import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('preact/hooks', () => ({ useEffect: () => {} }));

import { keepScreenOn } from '../src/lib/wakelock';

type Listener = () => void;

let listeners: Listener[];
let visibility: string;
let request: ReturnType<typeof vi.fn>;
let releases: ReturnType<typeof vi.fn>[];
let onRelease: Listener[];

function setVisible(v: 'visible' | 'hidden') {
  visibility = v;
  listeners.slice().forEach((l) => l());
}

const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  listeners = [];
  visibility = 'visible';
  releases = [];
  onRelease = [];
  request = vi.fn(async () => {
    const release = vi.fn(async () => {});
    releases.push(release);
    return { release, addEventListener: (_: string, l: Listener) => onRelease.push(l) };
  });
  vi.stubGlobal('document', {
    get visibilityState() {
      return visibility;
    },
    addEventListener: (_: string, l: Listener) => listeners.push(l),
    removeEventListener: (_: string, l: Listener) => {
      listeners = listeners.filter((x) => x !== l);
    }
  });
  vi.stubGlobal('navigator', { wakeLock: { request } });
});

afterEach(() => vi.unstubAllGlobals());

describe('keepScreenOn', () => {
  it('requests a screen lock on start', async () => {
    keepScreenOn();
    await flush();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith('screen');
  });

  it('re-requests when the page becomes visible again', async () => {
    keepScreenOn();
    await flush();
    setVisible('hidden');
    expect(request).toHaveBeenCalledTimes(1);
    setVisible('visible');
    await flush();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('does not request twice while a request is pending', async () => {
    keepScreenOn();
    setVisible('hidden');
    setVisible('visible');
    await flush();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('re-requests after the system releases the lock', async () => {
    keepScreenOn();
    await flush();
    onRelease.forEach((l) => l());
    setVisible('visible');
    await flush();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('does not request twice while a lock is held', async () => {
    keepScreenOn();
    await flush();
    setVisible('visible');
    await flush();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('releases on cleanup and does not re-request afterwards', async () => {
    const stop = keepScreenOn();
    await flush();
    stop();
    await flush();
    expect(releases[0]).toHaveBeenCalledTimes(1);
    expect(listeners).toHaveLength(0);
    setVisible('visible');
    await flush();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('releases a lock granted after cleanup', async () => {
    const stop = keepScreenOn();
    stop();
    await flush();
    expect(releases[0]).toHaveBeenCalledTimes(1);
  });

  it('is a no-op without the API', () => {
    vi.stubGlobal('navigator', {});
    expect(() => keepScreenOn()()).not.toThrow();
  });

  it('survives a rejected request and retries when visible again', async () => {
    request.mockRejectedValueOnce(new Error('denied'));
    keepScreenOn();
    await flush();
    setVisible('visible');
    await flush();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('survives a synchronous throw', () => {
    request.mockImplementation(() => {
      throw new Error('boom');
    });
    expect(() => keepScreenOn()()).not.toThrow();
  });
});

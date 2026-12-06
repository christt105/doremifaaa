import { useEffect } from 'preact/hooks';

interface Sentinel {
  release(): Promise<void>;
}

/** Keeps the screen on until the returned function is called. Never throws; does nothing where the Screen Wake Lock API is unavailable. */
export function keepScreenOn(): () => void {
  let stopped = false;
  let sentinel: Sentinel | null = null;

  const acquire = () => {
    if (stopped || sentinel || typeof navigator === 'undefined' || !navigator.wakeLock) return;
    try {
      void navigator.wakeLock
        .request('screen')
        .then((s) => {
          if (stopped) void s.release().catch(() => {});
          else sentinel = s;
        })
        .catch(() => {});
    } catch {
      return;
    }
  };

  const onVisibility = () => {
    if (document.visibilityState !== 'visible') {
      sentinel = null;
      return;
    }
    acquire();
  };

  document.addEventListener('visibilitychange', onVisibility);
  acquire();

  return () => {
    stopped = true;
    document.removeEventListener('visibilitychange', onVisibility);
    const s = sentinel;
    sentinel = null;
    if (s) void s.release().catch(() => {});
  };
}

export function useWakeLock(): void {
  useEffect(() => keepScreenOn(), []);
}

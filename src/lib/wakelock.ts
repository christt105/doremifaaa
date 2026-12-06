import { useEffect } from 'preact/hooks';

/** Keeps the screen on until the returned function is called. Never throws; does nothing where the Screen Wake Lock API is unavailable. */
export function keepScreenOn(): () => void {
  let stopped = false;
  let pending = false;
  let sentinel: WakeLockSentinel | null = null;

  const acquire = () => {
    if (stopped || pending || sentinel || typeof navigator === 'undefined' || !navigator.wakeLock) return;
    try {
      pending = true;
      void navigator.wakeLock
        .request('screen')
        .then((s) => {
          pending = false;
          if (stopped) return void s.release().catch(() => {});
          sentinel = s;
          s.addEventListener?.('release', () => {
            if (sentinel === s) sentinel = null;
          });
        })
        .catch(() => {
          pending = false;
        });
    } catch {
      pending = false;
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

/**
 * Debounced persistence of the current song URL for `options.resumeOnStart`.
 * Kept free of Electron imports so it can be unit-tested.
 */

export const SONG_URL_SAVE_DEBOUNCE_MS = 30_000;

type TimerHandle = ReturnType<typeof setTimeout>;

export interface DebouncedUrlSaverOptions {
  write: (url: string) => void;
  debounceMs?: number;
  setTimer?: (fn: () => void, delayMs: number) => TimerHandle;
  clearTimer?: (handle: TimerHandle) => void;
}

export const createDebouncedUrlSaver = ({
  write,
  debounceMs = SONG_URL_SAVE_DEBOUNCE_MS,
  setTimer = (fn, delayMs) => setTimeout(fn, delayMs),
  clearTimer = (handle) => clearTimeout(handle),
}: DebouncedUrlSaverOptions) => {
  let pendingUrl: string | undefined;
  let lastWrittenUrl: string | undefined;
  let timer: TimerHandle | undefined;

  const cancelPendingTimer = () => {
    if (timer !== undefined) {
      clearTimer(timer);
      timer = undefined;
    }
  };

  const flush = () => {
    cancelPendingTimer();
    if (pendingUrl === undefined) return;

    const url = pendingUrl;
    pendingUrl = undefined;
    if (url === lastWrittenUrl) return;

    lastWrittenUrl = url;
    write(url);
  };

  const schedule = (url: string | undefined | null) => {
    if (!url) return;
    // Same URL already waiting for the debounce: keep the original deadline.
    if (url === pendingUrl) return;

    pendingUrl = url;
    cancelPendingTimer();
    timer = setTimer(() => {
      timer = undefined;
      flush();
    }, debounceMs);
  };

  return {
    schedule,
    flush,
    getPendingUrl: () => pendingUrl,
  };
};

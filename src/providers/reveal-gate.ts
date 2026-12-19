/**
 * Decides when the main window is handed over from the splash.
 *
 * 'ready-to-show' fires on the first paint, which for YouTube Music is an empty
 * shell on the window's black background: showing the window right there leaves
 * ~0.5 s of black between the splash closing and the interface appearing. The
 * handoff therefore waits for the page to report that its interface is mounted,
 * with an upper bound so the window always shows up (offline, no session, a
 * consent page or any other page that never mounts the interface).
 *
 * This file is the pure part: "the signal or the cap, whichever arrives first,
 * exactly once". The probe lives next to it and the wiring in src/index.ts.
 */

/** Upper bound, counted from 'ready-to-show', before the window shows anyway. */
export const REVEAL_MAX_WAIT_MS = 4000;
/** Pause between two probes of the page. */
export const REVEAL_POLL_MS = 50;

/**
 * Runs inside the page. Resolves `true` once YouTube Music has mounted its
 * interface (layout, top bar, sidebar entries and player bar) and a frame has
 * had the chance to commit, `false` while it has not, and `'other'` for any
 * page that is not YouTube Music (consent, sign-in), which has no shell to wait
 * for. It only reads the DOM.
 */
export const INTERFACE_MOUNTED_PROBE = `(async () => {
  if (location.hostname !== 'music.youtube.com') return 'other';
  const q = (s) => document.querySelector(s);
  const mounted =
    document.readyState !== 'loading' &&
    q('ytmusic-app-layout') &&
    q('ytmusic-nav-bar') &&
    q('ytmusic-player-bar') &&
    document.querySelectorAll('ytmusic-guide-entry-renderer').length > 0;
  if (!mounted) return false;
  await new Promise((resolve) => {
    const done = () => resolve(undefined);
    setTimeout(done, 150);
    requestAnimationFrame(() => requestAnimationFrame(done));
  });
  return true;
})()`;

export const isInterfaceReady = (result: unknown): boolean =>
  result === true || result === 'other';

export interface RevealGateDeps {
  reveal: () => void;
  setTimer?: (callback: () => void, delayMs: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  maxWaitMs?: number;
}

export interface RevealGate {
  /** Starts the cap; call once, on 'ready-to-show'. */
  start(): void;
  /** The interface is ready. Reveals unless something already did. */
  signal(): void;
  readonly revealed: boolean;
  dispose(): void;
}

export const createRevealGate = (deps: RevealGateDeps): RevealGate => {
  const setTimer = deps.setTimer ?? ((cb, ms) => setTimeout(cb, ms));
  const clearTimer =
    deps.clearTimer ?? ((handle) => clearTimeout(handle as NodeJS.Timeout));
  let revealed = false;
  let timer: unknown = null;

  const stopTimer = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };

  const finish = () => {
    if (revealed) return;
    revealed = true;
    stopTimer();
    deps.reveal();
  };

  return {
    start() {
      if (revealed || timer !== null) return;
      timer = setTimer(finish, deps.maxWaitMs ?? REVEAL_MAX_WAIT_MS);
    },
    signal: finish,
    get revealed() {
      return revealed;
    },
    dispose() {
      revealed = true;
      stopTimer();
    },
  };
};

/**
 * Probes until the interface is ready, then calls `onReady` once. A probe that
 * throws (page navigating, renderer gone) counts as "not yet": the cap in the
 * gate is what guarantees the window shows.
 */
export const pollUntilInterfaceReady = (deps: {
  probe: () => Promise<unknown>;
  isStopped: () => boolean;
  onReady: () => void;
  wait?: (ms: number) => Promise<void>;
  pollMs?: number;
}): void => {
  const wait =
    deps.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const pollMs = deps.pollMs ?? REVEAL_POLL_MS;

  const run = async () => {
    while (!deps.isStopped()) {
      const result = await Promise.resolve()
        .then(deps.probe)
        .catch(() => false);
      if (deps.isStopped()) return;
      if (isInterfaceReady(result)) {
        deps.onReady();
        return;
      }
      await wait(pollMs);
    }
  };

  run().catch(() => undefined);
};

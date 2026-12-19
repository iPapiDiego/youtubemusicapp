/**
 * "Start paused": the first song that loads in an app session stays paused.
 *
 * Why: with `options.resumeOnStart` (or YTM's own autoplay) the saved watch
 * page starts playing by itself. The guard pauses through the player API
 * (`pauseVideo`, the same path as the pause button) and re-pauses if YTM
 * starts playback again while it settles. It never mutes, empties or touches
 * the <video> element.
 *
 * Scope: only the first `dataloaded` of the session. A page reload by the user
 * does not pause again (the flag lives in sessionStorage, which survives
 * reloads but not an app restart). A trusted user gesture or a play command
 * from the main process (media keys, tray, API) before/while enforcing
 * releases the guard, so deliberate playback is never blocked.
 */

/** Quiet time after the last enforced pause before the guard releases. */
export const START_PAUSED_SETTLE_MS = 2500;
/** Upper bound for the whole enforcement window. */
export const START_PAUSED_MAX_MS = 10_000;
export const START_PAUSED_STORAGE_KEY = 'peard:start-paused-done';

export type StartPausedPhase = 'waiting' | 'enforcing' | 'released';

export interface StartPausedDeps {
  /** Pause through the player API (pauseVideo). */
  pause: () => void;
  /** True when this app session already handled its first song. */
  isDone: () => boolean;
  markDone: () => void;
  setTimer: (callback: () => void, delayMs: number) => unknown;
  clearTimer: (handle: unknown) => void;
}

export interface StartPausedGuard {
  readonly phase: StartPausedPhase;
  /** Call on every `dataloaded`; only the first one matters. */
  onDataLoaded(): void;
  /** Call when the media element starts (or tries to start) playing. */
  onPlayAttempt(): void;
  /** The user (or a remote control) asked for playback / chose something. */
  onUserIntent(): void;
  dispose(): void;
}

export const createStartPausedGuard = (
  deps: StartPausedDeps,
): StartPausedGuard => {
  let phase: StartPausedPhase = 'waiting';
  let settleTimer: unknown = null;
  let maxTimer: unknown = null;

  const clearTimers = () => {
    if (settleTimer !== null) deps.clearTimer(settleTimer);
    if (maxTimer !== null) deps.clearTimer(maxTimer);
    settleTimer = null;
    maxTimer = null;
  };

  const release = () => {
    phase = 'released';
    clearTimers();
  };

  const armSettle = () => {
    if (settleTimer !== null) deps.clearTimer(settleTimer);
    settleTimer = deps.setTimer(release, START_PAUSED_SETTLE_MS);
  };

  return {
    get phase() {
      return phase;
    },
    onDataLoaded() {
      if (phase !== 'waiting') return;
      if (deps.isDone()) {
        release();
        return;
      }
      deps.markDone();
      phase = 'enforcing';
      maxTimer = deps.setTimer(release, START_PAUSED_MAX_MS);
      deps.pause();
      armSettle();
    },
    onPlayAttempt() {
      if (phase !== 'enforcing') return;
      deps.pause();
      armSettle();
    },
    onUserIntent() {
      if (phase === 'released') return;
      if (phase === 'waiting') deps.markDone();
      release();
    },
    dispose: release,
  };
};

type PlayerLike = {
  pauseVideo: () => void;
  getPlayerResponse?: () => {
    videoDetails?: { videoId?: string };
  } | null | undefined;
  addEventListener: (
    type: 'videodatachange',
    listener: (name: string) => void,
  ) => void;
  removeEventListener: (
    type: 'videodatachange',
    listener: (name: string) => void,
  ) => void;
};

let activeGuard: StartPausedGuard | null = null;

/** Wire the guard to the real player and DOM. No-op if already installed. */
export const installStartPaused = (api: PlayerLike): StartPausedGuard => {
  if (activeGuard) return activeGuard;

  const guard = createStartPausedGuard({
    pause: () => api.pauseVideo(),
    isDone: () => {
      try {
        return window.sessionStorage.getItem(START_PAUSED_STORAGE_KEY) === '1';
      } catch {
        return false;
      }
    },
    markDone: () => {
      try {
        window.sessionStorage.setItem(START_PAUSED_STORAGE_KEY, '1');
      } catch {
        // Storage unavailable: worst case a reload pauses once more.
      }
    },
    setTimer: (cb, ms) => window.setTimeout(cb, ms),
    clearTimer: (handle) => window.clearTimeout(handle as number),
  });
  activeGuard = guard;

  const onPlay = () => guard.onPlayAttempt();
  const onGesture = (event: Event) => {
    if (event.isTrusted) guard.onUserIntent();
  };

  // Media events do not bubble: capture them on the document so the guard
  // follows whichever <video> YTM is using.
  document.addEventListener('play', onPlay, true);
  document.addEventListener('playing', onPlay, true);
  document.addEventListener('pointerdown', onGesture, true);
  document.addEventListener('keydown', onGesture, true);

  const detach = () => {
    document.removeEventListener('play', onPlay, true);
    document.removeEventListener('playing', onPlay, true);
    document.removeEventListener('pointerdown', onGesture, true);
    document.removeEventListener('keydown', onGesture, true);
  };

  const dataListener = (name: string) => {
    if (name !== 'dataloaded') return;
    api.removeEventListener('videodatachange', dataListener);
    guard.onDataLoaded();
    pollRelease();
  };

  // Detach the DOM listeners once the guard has released.
  const pollRelease = () => {
    if (guard.phase === 'released') {
      detach();
      return;
    }
    window.setTimeout(pollRelease, 500);
  };

  if (api.getPlayerResponse?.()?.videoDetails?.videoId) {
    // The song was already loaded when the player API appeared.
    guard.onDataLoaded();
    pollRelease();
  } else {
    api.addEventListener('videodatachange', dataListener);
  }

  return guard;
};

/** Release the guard from outside (e.g. play command from the main process). */
export const notifyStartPausedUserIntent = () => {
  activeGuard?.onUserIntent();
};

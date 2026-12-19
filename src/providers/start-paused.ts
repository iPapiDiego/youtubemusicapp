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
 * reloads but not an app restart).
 *
 * What releases the guard (deliberate playback is never blocked):
 * - a trusted PLAYBACK gesture (see `isPlaybackGesture`), in any phase;
 *   focusing the window or typing in the search box does NOT release it;
 * - a playback command from the main process (play, toggle-play, next,
 *   previous, queue index, seek: media keys, MPRIS, tray, API);
 * - safety net: a `dataloaded` for a different videoId than the first one
 *   (the user or the queue moved on to another song while enforcing);
 * - the settle / max timers.
 * Synthetic (untrusted) `play` events, such as the one smooth-transitions
 * dispatches, are not playback attempts.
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
  /** Called once when the guard reaches the released phase. */
  onRelease?: () => void;
}

export interface StartPausedGuard {
  readonly phase: StartPausedPhase;
  /**
   * Call on every `dataloaded`. The first one starts the enforcement; a later
   * one with a different videoId (while enforcing) releases the guard.
   */
  onDataLoaded(videoId?: string): void;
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
  let firstVideoId: string | undefined;
  let settleTimer: unknown = null;
  let maxTimer: unknown = null;

  const clearTimers = () => {
    if (settleTimer !== null) deps.clearTimer(settleTimer);
    if (maxTimer !== null) deps.clearTimer(maxTimer);
    settleTimer = null;
    maxTimer = null;
  };

  const release = () => {
    if (phase === 'released') return;
    phase = 'released';
    clearTimers();
    deps.onRelease?.();
  };

  const armSettle = () => {
    if (settleTimer !== null) deps.clearTimer(settleTimer);
    settleTimer = deps.setTimer(release, START_PAUSED_SETTLE_MS);
  };

  return {
    get phase() {
      return phase;
    },
    onDataLoaded(videoId) {
      if (phase === 'enforcing') {
        if (!firstVideoId) firstVideoId = videoId;
        else if (videoId && videoId !== firstVideoId) release();
        return;
      }
      if (phase !== 'waiting') return;
      if (deps.isDone()) {
        release();
        return;
      }
      firstVideoId = videoId;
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
    listener: (name: string, videoData?: { videoId?: string }) => void,
  ) => void;
  removeEventListener: (
    type: 'videodatachange',
    listener: (name: string, videoData?: { videoId?: string }) => void,
  ) => void;
};

/**
 * Elements whose click means "play something": the player bar (play/pause,
 * next, previous, progress), the play buttons and the song rows/cards that
 * start playback when clicked. Everything else (nav bar, search box, window
 * focus clicks, empty areas) is not a playback gesture.
 */
export const PLAYBACK_GESTURE_SELECTOR = [
  'ytmusic-player-bar',
  '#play-pause-button',
  'ytmusic-play-button-renderer',
  'ytmusic-responsive-list-item-renderer',
  'ytmusic-two-row-item-renderer',
].join(', ');

type GestureTarget = {
  matches?: (selector: string) => boolean;
  tagName?: string;
  isContentEditable?: boolean;
};

export type GestureEventLike = {
  type: string;
  key?: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  target?: unknown;
  composedPath?: () => unknown[];
};

const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

/**
 * True for a gesture that asks for playback: a click on a playback control /
 * song row, or Space, K or MediaPlayPause outside editable fields and without
 * modifiers (typing in the search box never counts).
 */
export const isPlaybackGesture = (event: GestureEventLike): boolean => {
  const path = (event.composedPath?.() ?? [event.target]) as GestureTarget[];
  if (event.type === 'pointerdown') {
    return path.some(
      (el) =>
        typeof el?.matches === 'function' &&
        el.matches(PLAYBACK_GESTURE_SELECTOR),
    );
  }
  if (event.type === 'keydown') {
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    const isPlayKey =
      event.key === ' ' ||
      event.code === 'Space' ||
      event.key === 'k' ||
      event.key === 'K' ||
      event.key === 'MediaPlayPause';
    if (!isPlayKey) return false;
    if (event.key === 'MediaPlayPause') return true;
    const origin = path[0];
    const editable =
      !!origin &&
      (origin.isContentEditable === true ||
        (typeof origin.tagName === 'string' &&
          EDITABLE_TAGS.has(origin.tagName.toUpperCase())));
    return !editable;
  }
  return false;
};

let activeGuard: StartPausedGuard | null = null;

/** Wire the guard to the real player and DOM. No-op if already installed. */
export const installStartPaused = (api: PlayerLike): StartPausedGuard => {
  if (activeGuard) return activeGuard;

  const onPlay = (event: Event) => {
    // Synthetic 'play' events (e.g. smooth-transitions resync) are not YTM
    // starting playback.
    if (event.isTrusted) guard.onPlayAttempt();
  };
  const onGesture = (event: Event) => {
    if (event.isTrusted && isPlaybackGesture(event)) {
      guard.onUserIntent();
    }
  };
  const dataListener = (name: string, videoData?: { videoId?: string }) => {
    if (name === 'dataloaded') guard.onDataLoaded(videoData?.videoId);
  };

  const detach = () => {
    document.removeEventListener('play', onPlay, true);
    document.removeEventListener('playing', onPlay, true);
    document.removeEventListener('pointerdown', onGesture, true);
    document.removeEventListener('keydown', onGesture, true);
    api.removeEventListener('videodatachange', dataListener);
  };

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
    onRelease: detach,
  });
  activeGuard = guard;

  // Media events do not bubble: capture them on the document so the guard
  // follows whichever <video> YTM is using.
  document.addEventListener('play', onPlay, true);
  document.addEventListener('playing', onPlay, true);
  document.addEventListener('pointerdown', onGesture, true);
  document.addEventListener('keydown', onGesture, true);
  api.addEventListener('videodatachange', dataListener);

  const loadedId = api.getPlayerResponse?.()?.videoDetails?.videoId;
  if (loadedId) {
    // The song was already loaded when the player API appeared.
    guard.onDataLoaded(loadedId);
  }

  return guard;
};

/** Release the guard from outside (e.g. play command from the main process). */
export const notifyStartPausedUserIntent = () => {
  activeGuard?.onUserIntent();
};

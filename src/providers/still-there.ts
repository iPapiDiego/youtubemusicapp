import { isPlaybackGesture } from './start-paused';

export const STILL_THERE_RENDERER_TAG = 'ytmusic-you-there-renderer';
export const STILL_THERE_DIALOG_TAG = 'tp-yt-paper-dialog';
export const STILL_THERE_BACKDROP_TAG = 'tp-yt-iron-overlay-backdrop';
/** The dismiss plugin announces it is about to close the warning dialog. */
export const STILL_THERE_PLUGIN_DISMISS_EVENT = 'still-there:plugin-dismiss';
/** How often `window._lact` is refreshed while music is playing. */
export const STILL_THERE_REFRESH_MS = 60_000;
/** Do not insist on resuming within this window after a resume attempt. */
export const STILL_THERE_COOLDOWN_MS = 60_000;
/** Low-cost fallback scan for an already-mounted dialog that gets reopened. */
export const STILL_THERE_SCAN_MS = 500;
/** How long after a pause it still counts as "was playing just before". */
export const STILL_THERE_RECENT_PLAY_MS = 10_000;
/** A trusted playback gesture this close to a pause means the user paused. */
export const STILL_THERE_GESTURE_MS = 2_000;
/** A warning can close just before YTM delivers the pause it causes. */
export const STILL_THERE_PENDING_RESUME_MS = 1_500;
/** Waiting for the paper-dialog close animation before forcing its backdrop. */
export const STILL_THERE_BACKDROP_CLEANUP_MS = 400;

const PLAYING_STATES = new Set([1, 3]); // 1: playing, 3: buffering

type TimerHandle = unknown;

interface DialogLike extends Element {
  opened?: boolean;
  close?: () => void;
  backdropElement?: Element | null;
  _backdropElement?: Element | null;
  backdrop?: Element | null;
  _backdrop?: Element | null;
}

interface CloseableElement extends Element {
  close?: () => void;
}

export type StillThereWindow = Omit<Window, 'ipcRenderer'> & {
  MutationObserver?: typeof MutationObserver;
  ipcRenderer?: {
    on?: (channel: string, listener: (...args: unknown[]) => void) => void;
  };
};

export interface StillTherePlayer {
  getPlayerState: () => number | undefined;
  playVideo: () => void;
}

export interface StillThereEnvironment {
  document: Document;
  window: StillThereWindow;
  getPlayerState: () => number | undefined;
  playVideo: () => void;
  now: () => number;
  setInterval: (callback: () => void, delayMs: number) => TimerHandle;
  clearInterval: (handle: TimerHandle) => void;
  setTimeout: (callback: () => void, delayMs: number) => TimerHandle;
  clearTimeout: (handle: TimerHandle) => void;
}

export interface StillThereController {
  refresh: () => boolean;
  scan: () => void;
  notifyUserIntent: () => void;
  notifyUserPaused: () => void;
  dispose: () => void;
}

const isElementNode = (value: unknown): value is Element => {
  if (typeof value !== 'object' || value === null) return false;
  const node = value as { nodeType?: unknown; localName?: unknown };
  return node.nodeType === 1 && typeof node.localName === 'string';
};

const isDialogOpen = (dialog: DialogLike): boolean => {
  if (typeof dialog.opened === 'boolean') return dialog.opened;
  if (dialog.hasAttribute('opened')) return true;
  return dialog.hasAttribute('open');
};

const isPlayingState = (state: number | undefined): boolean =>
  typeof state === 'number' && PLAYING_STATES.has(state);

const hasRenderer = (node: Node): boolean => {
  if (!isElementNode(node)) return false;
  if (node.localName === STILL_THERE_RENDERER_TAG) return true;
  return node.getElementsByTagName(STILL_THERE_RENDERER_TAG).length > 0;
};

/**
 * Keeps YouTube Music from pausing for inactivity or blocking clicks with its
 * "Are you still there?" dialog.
 */
export const setupStillThere = (
  player: StillTherePlayer,
  overrides: Partial<StillThereEnvironment> = {},
): StillThereController => {
  const win: StillThereWindow = overrides.window ?? window;
  const doc = overrides.document ?? document;
  const env: StillThereEnvironment = {
    document: doc,
    window: win,
    getPlayerState: overrides.getPlayerState ?? player.getPlayerState,
    playVideo: overrides.playVideo ?? player.playVideo,
    now: overrides.now ?? (() => Date.now()),
    setInterval:
      overrides.setInterval ??
      ((callback, ms) => win.setInterval(callback, ms)),
    clearInterval:
      overrides.clearInterval ??
      ((handle) => win.clearInterval(handle as number)),
    setTimeout:
      overrides.setTimeout ?? ((callback, ms) => win.setTimeout(callback, ms)),
    clearTimeout:
      overrides.clearTimeout ??
      ((handle) => win.clearTimeout(handle as number)),
  };

  let disposed = false;
  let playing = false;
  let lastStoppedAt: number | null = null;
  let userPaused = false;
  let lastUserGestureAt = -Infinity;
  let lastResumeAt: number | null = null;
  let suppressed = false;
  let pendingResumeUntil: number | null = null;

  const handledDialogs = new Set<Element>();

  const safePlayerState = (): number | undefined => {
    try {
      return env.getPlayerState();
    } catch {
      return undefined;
    }
  };

  const isPlayingNow = (): boolean => {
    const state = safePlayerState();
    if (typeof state === 'number') return isPlayingState(state);
    return playing;
  };

  const refresh = (): boolean => {
    if (!isPlayingNow()) return false;
    try {
      env.window._lact = env.now();
    } catch {
      return false;
    }
    return true;
  };

  const markPlaybackActive = (): void => {
    playing = true;
    lastStoppedAt = null;
    userPaused = false;
    pendingResumeUntil = null;
  };

  const resumePlayback = (): void => {
    if (disposed || userPaused || suppressed) return;
    const at = env.now();
    if (lastResumeAt !== null && at - lastResumeAt < STILL_THERE_COOLDOWN_MS) {
      suppressed = true;
      return;
    }
    const previousResumeAt = lastResumeAt;
    lastResumeAt = at;
    pendingResumeUntil = null;
    try {
      env.playVideo();
      playing = true;
      lastStoppedAt = null;
      userPaused = false;
    } catch {
      lastResumeAt = previousResumeAt;
    }
  };

  const onPlaybackActive = (): void => {
    markPlaybackActive();
    refresh();
  };

  const onPlaybackPaused = (): void => {
    if (!playing) return;
    playing = false;
    const at = env.now();
    lastStoppedAt = at;
    if (at - lastUserGestureAt <= STILL_THERE_GESTURE_MS) {
      userPaused = true;
    }
    if (
      !userPaused &&
      lastResumeAt !== null &&
      at - lastResumeAt < STILL_THERE_COOLDOWN_MS
    ) {
      suppressed = true;
    }
    if (
      !userPaused &&
      !suppressed &&
      pendingResumeUntil !== null &&
      at <= pendingResumeUntil
    ) {
      resumePlayback();
    }
  };

  const onPlaybackEnded = (): void => {
    playing = false;
    lastStoppedAt = null;
  };

  const getBackdropRefs = (dialog: DialogLike): Element[] => {
    const found: Element[] = [];
    const seen = new Set<Element>();
    const add = (value: unknown): void => {
      if (
        isElementNode(value) &&
        value.localName === STILL_THERE_BACKDROP_TAG &&
        !seen.has(value)
      ) {
        seen.add(value);
        found.push(value);
      }
    };
    add(dialog.backdropElement);
    add(dialog._backdropElement);
    add(dialog.backdrop);
    add(dialog._backdrop);
    try {
      for (const key of Object.keys(dialog)) {
        try {
          add((dialog as unknown as Record<string, unknown>)[key]);
        } catch {
          // Some Polymer getters are not readable; ignore that key.
        }
      }
    } catch {
      // Non-enumerable or exotic dialog object: property refs are optional.
    }
    for (const backdrop of dialog.querySelectorAll(STILL_THERE_BACKDROP_TAG)) {
      add(backdrop);
    }
    const shadowRoot = dialog.shadowRoot;
    if (shadowRoot) {
      for (const backdrop of shadowRoot.querySelectorAll(
        STILL_THERE_BACKDROP_TAG,
      )) {
        add(backdrop);
      }
    }
    return found;
  };

  const isBackdropClaimedByOtherOpenDialog = (
    backdrop: Element,
    warningDialog: DialogLike,
  ): boolean => {
    for (const node of doc.querySelectorAll(STILL_THERE_DIALOG_TAG)) {
      if (node === warningDialog) continue;
      const dialog = node as DialogLike;
      if (!isDialogOpen(dialog)) continue;
      if (getBackdropRefs(dialog).includes(backdrop)) return true;
    }
    return false;
  };

  const isBackdropCapturing = (backdrop: Element): boolean => {
    if (!backdrop.isConnected) return false;
    const style = env.window.getComputedStyle?.(backdrop);
    if (!style) return true;
    if (
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.pointerEvents === 'none'
    ) {
      return false;
    }
    return true;
  };

  const cleanOrphanBackdrop = (
    backdrop: Element,
    warningDialog: DialogLike,
  ): void => {
    if (disposed || !backdrop.isConnected) return;
    if (isBackdropClaimedByOtherOpenDialog(backdrop, warningDialog)) return;
    if (!isBackdropCapturing(backdrop)) return;
    backdrop.remove();
  };

  const findWarningBackdrop = (warningDialog: DialogLike): Element | null => {
    const own = getBackdropRefs(warningDialog);
    if (own.length > 0) return own[0] ?? null;

    const otherClaimed = new Set<Element>();
    for (const node of doc.querySelectorAll(STILL_THERE_DIALOG_TAG)) {
      if (node === warningDialog) continue;
      const dialog = node as DialogLike;
      if (!isDialogOpen(dialog)) continue;
      for (const backdrop of getBackdropRefs(dialog)) {
        otherClaimed.add(backdrop);
      }
    }
    const unclaimed = [
      ...doc.querySelectorAll(STILL_THERE_BACKDROP_TAG),
    ].filter((backdrop) => !otherClaimed.has(backdrop));
    if (unclaimed.length === 1) return unclaimed[0] ?? null;
    if (unclaimed.length > 1) {
      const capturing = unclaimed.filter((backdrop) =>
        isBackdropCapturing(backdrop),
      );
      if (capturing.length > 0) return capturing[capturing.length - 1] ?? null;
      return unclaimed[unclaimed.length - 1] ?? null;
    }
    return null;
  };

  const closeWarningDialog = (dialog: DialogLike, renderer: Element): void => {
    const closeDialog = (dialog as CloseableElement).close;
    if (typeof closeDialog === 'function') {
      try {
        closeDialog.call(dialog);
        return;
      } catch {
        // Fall through to the renderer API / removal below.
      }
    }
    const closeRenderer = (renderer as CloseableElement).close;
    if (typeof closeRenderer === 'function') {
      try {
        closeRenderer.call(renderer);
        return;
      } catch {
        // Fall through to removal below.
      }
    }
    const target = dialog.isConnected ? dialog : renderer;
    target.remove();
  };

  const handleWarning = (
    renderer: Element,
    dialog: DialogLike,
    backdrop: Element | null,
  ): void => {
    const at = env.now();
    const state = safePlayerState();
    const activeNow = isPlayingState(state);
    if (activeNow && !playing) markPlaybackActive();

    const stoppedRecently =
      lastStoppedAt !== null &&
      at - lastStoppedAt <= STILL_THERE_RECENT_PLAY_MS;
    const wasPlayingBefore = (playing || stoppedRecently) && !userPaused;
    const tooSoon =
      lastResumeAt !== null && at - lastResumeAt < STILL_THERE_COOLDOWN_MS;
    if (tooSoon) suppressed = true;
    const canResume = wasPlayingBefore && !suppressed;

    closeWarningDialog(dialog, renderer);

    if (backdrop) {
      cleanOrphanBackdrop(backdrop, dialog);
      env.setTimeout(() => {
        cleanOrphanBackdrop(backdrop, dialog);
      }, STILL_THERE_BACKDROP_CLEANUP_MS);
    }

    handledDialogs.add(dialog);
    const forgetHandledDialog = (): void => {
      if (!dialog.isConnected || !isDialogOpen(dialog)) {
        handledDialogs.delete(dialog);
      }
    };
    forgetHandledDialog();
    if (handledDialogs.has(dialog)) {
      env.setTimeout(forgetHandledDialog, STILL_THERE_BACKDROP_CLEANUP_MS);
    }

    if (!canResume) return;
    if (activeNow) {
      // YTM may stop the media a tick after mounting its warning dialog.
      pendingResumeUntil = at + STILL_THERE_PENDING_RESUME_MS;
    } else {
      resumePlayback();
    }
  };

  const scan = (): void => {
    if (disposed) return;
    const renderers = doc.getElementsByTagName(STILL_THERE_RENDERER_TAG);
    if (renderers.length === 0) {
      if (handledDialogs.size > 0) {
        for (const dialog of [...handledDialogs]) {
          if (!dialog.isConnected || !isDialogOpen(dialog)) {
            handledDialogs.delete(dialog);
          }
        }
      }
      return;
    }

    for (let index = 0; index < renderers.length; index++) {
      const renderer = renderers[index];
      if (!renderer) continue;
      const dialogNode = renderer.closest(STILL_THERE_DIALOG_TAG);
      if (!isElementNode(dialogNode)) continue;
      const dialog = dialogNode as DialogLike;
      if (!isDialogOpen(dialog)) {
        handledDialogs.delete(dialog);
        continue;
      }
      if (handledDialogs.has(dialog)) continue;
      const backdrop = findWarningBackdrop(dialog);
      handleWarning(renderer, dialog, backdrop);
    }
  };

  const notifyUserIntent = (): void => {
    lastUserGestureAt = env.now();
    suppressed = false;
    userPaused = false;
  };

  const notifyUserPaused = (): void => {
    const at = env.now();
    lastUserGestureAt = at;
    suppressed = false;
    userPaused = true;
    if (playing) {
      playing = false;
      lastStoppedAt = at;
    }
  };

  const onPointerDown = (event: Event): void => {
    if (event.isTrusted && isPlaybackGesture(event)) notifyUserIntent();
  };

  const onKeyDown = (event: Event): void => {
    if (event.isTrusted && isPlaybackGesture(event)) notifyUserIntent();
  };

  const onMediaPlay = (): void => {
    onPlaybackActive();
  };

  const onMediaPause = (): void => {
    onPlaybackPaused();
  };

  const onMediaEnded = (): void => {
    onPlaybackEnded();
  };

  const onPluginDismiss = (): void => {
    scan();
  };

  const documentEvents: [string, (event: Event) => void, boolean][] = [
    ['pointerdown', onPointerDown, true],
    ['keydown', onKeyDown, true],
    ['play', onMediaPlay, true],
    ['playing', onMediaPlay, true],
    ['pause', onMediaPause, true],
    ['ended', onMediaEnded, true],
  ];
  for (const [type, listener, capture] of documentEvents) {
    doc.addEventListener(type, listener, capture);
  }
  doc.addEventListener(STILL_THERE_PLUGIN_DISMISS_EVENT, onPluginDismiss);

  const ipc = win.ipcRenderer;
  if (ipc && typeof ipc.on === 'function') {
    ipc.on('peard:pause', () => notifyUserPaused());
    ipc.on('peard:play', () => notifyUserIntent());
    ipc.on('peard:toggle-play', () => notifyUserIntent());
  }

  let observer: MutationObserver | null = null;
  const ObserverConstructor =
    env.window.MutationObserver ??
    (typeof MutationObserver === 'function' ? MutationObserver : undefined);
  if (ObserverConstructor) {
    const body = doc.body ?? doc.documentElement;
    observer = new ObserverConstructor((mutations) => {
      if (disposed) return;
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (
            isElementNode(node) &&
            (node.localName === STILL_THERE_DIALOG_TAG || hasRenderer(node))
          ) {
            scan();
            return;
          }
        }
      }
    });
    // Only direct children of body: no callback storm for page-wide mutations.
    observer.observe(body, { childList: true });
  }

  const scanTimer = env.setInterval(scan, STILL_THERE_SCAN_MS);
  const refreshTimer = env.setInterval(() => {
    refresh();
  }, STILL_THERE_REFRESH_MS);

  // Initialize state and refresh immediately at startup, even if YTM is still
  // preparing the player (the first refresh is unconditional).
  playing = isPlayingState(safePlayerState());
  if (playing) lastStoppedAt = null;
  try {
    env.window._lact = env.now();
  } catch {
    // The page can lock _lact in tests; prevention is best effort.
  }
  scan();

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    observer?.disconnect();
    observer = null;
    env.clearInterval(scanTimer);
    env.clearInterval(refreshTimer);
    for (const [type, listener, capture] of documentEvents) {
      doc.removeEventListener(type, listener, capture);
    }
    doc.removeEventListener(STILL_THERE_PLUGIN_DISMISS_EVENT, onPluginDismiss);
    handledDialogs.clear();
  };

  return {
    refresh,
    scan,
    notifyUserIntent,
    notifyUserPaused,
    dispose,
  };
};

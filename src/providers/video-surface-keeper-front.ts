import { deriveSurfaceFlags, isDocumentOccluded } from './host-visibility';
import {
  VIDEO_SURFACE_AUXILIARY_STATE,
  VIDEO_SURFACE_COMMIT_KICK,
  VIDEO_SURFACE_DETACHED_ATTR,
  VIDEO_SURFACE_HOST_HIDDEN,
  VIDEO_SURFACE_PROBE_RESTORE,
  VIDEO_SURFACE_QUERY_STATE,
  type VideoSurfaceState,
} from './video-surface-channels';

const PLAYER_VIDEO_SELECTOR =
  '#movie_player video:not(#bls-video), #song-video video:not(#bls-video)';
const STALL_THRESHOLD_MS = 220;
const STALL_CHECK_INTERVAL_MS = 100;
const STALL_CHECK_JANK_MS = 180;
const STALL_CONSECUTIVE_CHECKS = 2;
const RECOVERY_FRAME_MAX_DT_MS = 50;
const RECOVERY_CONSECUTIVE_FRAMES = 12;
const FALSE_RECOVERY_WINDOW_MS = 1500;
const SHOW_RESYNC_DELAY_MS = 150;

let initialized = false;

export function setupVideoSurfaceKeeper(): void {
  if (initialized) return;
  initialized = true;

  let hasAuxiliaryWindow = false;
  let hostHidden = false;
  let stateRevision = 0;
  let queryRevision = 0;
  // Chromium reports the window as covered (other window / full-screen app)
  // through visibilityState, only while background throttling is on.
  let occluded = isDocumentOccluded(document.visibilityState);
  let detachedByStall = false;
  let requireUserSignalToRestore = false;

  let watching = false;
  let rafId: number | null = null;
  let stallTimer: number | null = null;
  let lastRafAt = 0;
  let prevRafAt = 0;
  let lastStallCheckAt = 0;
  let consecutiveStalledChecks = 0;
  let usedJankGrace = false;
  let consecutiveFastRafs = 0;
  let lastAutoRestoreAt = 0;

  let probeCanvas: HTMLCanvasElement | null = null;
  let probeCtx: CanvasRenderingContext2D | null = null;
  let probeFlip = 0;

  const findPlayerVideo = (): HTMLVideoElement | null =>
    document.querySelector<HTMLVideoElement>(PLAYER_VIDEO_SELECTOR);

  const isVideoPlaying = (): boolean => {
    const video = findPlayerVideo();
    return Boolean(
      video &&
      !video.paused &&
      !video.ended &&
      video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
      video.videoWidth > 0,
    );
  };

  const paintProbePixel = (): void => {
    if (!probeCtx) return;
    probeFlip ^= 1;
    probeCtx.fillStyle = probeFlip ? '#010101' : '#feffff';
    probeCtx.fillRect(0, 0, 1, 1);
  };

  // A non-culled 1x1 damage probe keeps an occluded Wayland surface
  // backpressured at 0 Hz rAF instead of falling back to synthetic 60 Hz, so
  // rAF resumes strictly when the compositor uncovers the window.
  const ensureProbeCanvas = (): void => {
    if (probeCanvas) return;
    const host = document.body ?? document.documentElement;
    if (!host) return;
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText =
      'position:fixed;left:0;top:0;width:1px;height:1px;pointer-events:none;opacity:0.004;z-index:2147483647;';
    host.appendChild(canvas);
    probeCanvas = canvas;
    probeCtx = canvas.getContext('2d');
    paintProbePixel();
  };

  const removeProbeCanvas = (): void => {
    if (!probeCanvas) return;
    probeCanvas.remove();
    probeCanvas = null;
    probeCtx = null;
  };

  const notVisible = (): boolean => hostHidden || occluded;

  const syncDetachedAttribute = (): void => {
    const flags = deriveSurfaceFlags({ hostHidden, occluded, detachedByStall });
    const detached = flags.detached;
    document.documentElement?.toggleAttribute(
      'data-host-hidden',
      flags.hostHiddenAttr,
    );
    if (detached) {
      document.documentElement?.setAttribute(
        VIDEO_SURFACE_DETACHED_ATTR,
        'true',
      );
      if (detachedByStall && !notVisible() && !requireUserSignalToRestore) {
        ensureProbeCanvas();
      } else {
        removeProbeCanvas();
      }
      return;
    }

    document.documentElement?.removeAttribute(VIDEO_SURFACE_DETACHED_ATTR);
    removeProbeCanvas();
  };

  const stopStallTimer = (): void => {
    if (stallTimer !== null) {
      window.clearInterval(stallTimer);
      stallTimer = null;
    }
    consecutiveStalledChecks = 0;
    usedJankGrace = false;
  };

  const stopWatching = (): void => {
    watching = false;
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    stopStallTimer();
  };

  const checkStall = (): void => {
    if (!watching || notVisible() || detachedByStall || !hasAuxiliaryWindow) {
      return;
    }
    if (!isVideoPlaying()) {
      syncWatchdog();
      return;
    }
    const now = performance.now();
    const checkDt = lastStallCheckAt > 0 ? now - lastStallCheckAt : 0;
    lastStallCheckAt = now;

    // A one-off main-thread freeze delays setInterval itself; grant a single
    // grace tick so Polymer track-switch jank never hides video in a visible
    // main window, while still triggering if timers are clamped (e.g. 1 Hz
    // background throttling) with zero rAFs across consecutive checks.
    if (checkDt >= STALL_CHECK_JANK_MS && !usedJankGrace) {
      usedJankGrace = true;
      consecutiveStalledChecks = 0;
      lastRafAt = now;
      return;
    }

    if (now - lastRafAt < STALL_THRESHOLD_MS) {
      consecutiveStalledChecks = 0;
      return;
    }

    consecutiveStalledChecks += 1;
    if (!usedJankGrace && consecutiveStalledChecks < STALL_CONSECUTIVE_CHECKS) {
      return;
    }

    if (
      lastAutoRestoreAt > 0 &&
      now - lastAutoRestoreAt < FALSE_RECOVERY_WINDOW_MS
    ) {
      requireUserSignalToRestore = true;
    }
    detachedByStall = true;
    consecutiveFastRafs = 0;
    stopStallTimer();
    syncDetachedAttribute();
    window.ipcRenderer.invoke(VIDEO_SURFACE_COMMIT_KICK).catch(() => undefined);
  };

  const onRaf = (now: number): void => {
    rafId = null;
    if (!watching) return;

    const dt = now - prevRafAt;
    prevRafAt = now;
    lastRafAt = now;
    consecutiveStalledChecks = 0;
    usedJankGrace = false;

    if (detachedByStall && !notVisible() && !requireUserSignalToRestore) {
      paintProbePixel();
      if (dt < RECOVERY_FRAME_MAX_DT_MS) {
        consecutiveFastRafs += 1;
        if (consecutiveFastRafs >= RECOVERY_CONSECUTIVE_FRAMES) {
          lastAutoRestoreAt = now;
          detachedByStall = false;
          consecutiveFastRafs = 0;
          syncDetachedAttribute();
          syncWatchdog();
          if (!watching) return;
        }
      } else {
        consecutiveFastRafs = 0;
      }
    }

    rafId = window.requestAnimationFrame(onRaf);
  };

  function syncWatchdog(): void {
    const shouldWatch =
      hasAuxiliaryWindow &&
      !notVisible() &&
      (detachedByStall || isVideoPlaying());

    if (!shouldWatch) {
      stopWatching();
      if (!hasAuxiliaryWindow) {
        detachedByStall = false;
        requireUserSignalToRestore = false;
        lastAutoRestoreAt = 0;
      }
      syncDetachedAttribute();
      return;
    }

    if (!watching) {
      watching = true;
      const now = performance.now();
      lastRafAt = now;
      prevRafAt = now;
      consecutiveFastRafs = 0;
      rafId = window.requestAnimationFrame(onRaf);
    }

    if (!detachedByStall && stallTimer === null) {
      lastStallCheckAt = performance.now();
      consecutiveStalledChecks = 0;
      usedJankGrace = false;
      stallTimer = window.setInterval(checkStall, STALL_CHECK_INTERVAL_MS);
    } else if (detachedByStall) {
      stopStallTimer();
    }
  }

  const restoreFromSignal = (): void => {
    requireUserSignalToRestore = false;
    lastAutoRestoreAt = 0;
    if (!detachedByStall) return;
    detachedByStall = false;
    consecutiveFastRafs = 0;
    const now = performance.now();
    lastRafAt = now;
    prevRafAt = now;
    syncDetachedAttribute();
    syncWatchdog();
  };

  const handleVideoEvent = (event: Event): void => {
    const target = event.target;
    if (!(target instanceof HTMLVideoElement) || target.id === 'bls-video') {
      return;
    }
    syncWatchdog();
  };

  for (const eventName of [
    'play',
    'playing',
    'pause',
    'ended',
    'loadeddata',
    'emptied',
  ]) {
    document.addEventListener(eventName, handleVideoEvent, {
      capture: true,
      passive: true,
    });
  }

  window.addEventListener('focus', restoreFromSignal);
  window.addEventListener('pointerdown', restoreFromSignal, { passive: true });
  document.documentElement?.addEventListener(
    'pointerenter',
    restoreFromSignal,
    { passive: true },
  );

  window.ipcRenderer.on(
    VIDEO_SURFACE_AUXILIARY_STATE,
    (_event, open: unknown) => {
      stateRevision += 1;
      hasAuxiliaryWindow = open === true;
      if (!hasAuxiliaryWindow) {
        detachedByStall = false;
        requireUserSignalToRestore = false;
        lastAutoRestoreAt = 0;
      }
      syncDetachedAttribute();
      syncWatchdog();
    },
  );

  window.ipcRenderer.on(
    VIDEO_SURFACE_HOST_HIDDEN,
    (_event, hidden: unknown) => {
      stateRevision += 1;
      hostHidden = hidden === true;
      if (!hostHidden) {
        detachedByStall = false;
        requireUserSignalToRestore = false;
        lastAutoRestoreAt = 0;
      }
      syncDetachedAttribute();
      syncWatchdog();
      if (!hostHidden) {
        // The host also clears the attribute by script when it shows the
        // window; re-assert it if the page is still covered.
        window.setTimeout(resyncOcclusion, SHOW_RESYNC_DELAY_MS);
      }
    },
  );

  window.ipcRenderer.on(VIDEO_SURFACE_PROBE_RESTORE, () => {
    if (!notVisible()) {
      restoreFromSignal();
    }
  });

  // Covered by another window or full-screen app (macOS occlusion), and
  // minimize / Cmd+H as seen by Chromium itself. Same flags, same attributes,
  // so the CSS pause, the background shader and the lyrics react alike.
  function resyncOcclusion(): void {
    const next = isDocumentOccluded(document.visibilityState);
    if (next === occluded) {
      syncDetachedAttribute();
      return;
    }
    occluded = next;
    if (!notVisible()) {
      detachedByStall = false;
      requireUserSignalToRestore = false;
      lastAutoRestoreAt = 0;
    }
    syncDetachedAttribute();
    syncWatchdog();
  }

  const queryState = (): void => {
    const revision = stateRevision;
    const query = ++queryRevision;
    window.ipcRenderer
      .invoke(VIDEO_SURFACE_QUERY_STATE)
      .then((state) => {
        if (revision !== stateRevision || query !== queryRevision) return;
        if (!state || typeof state !== 'object') return;
        const typed = state as Partial<VideoSurfaceState>;
        hasAuxiliaryWindow = typed.hasAuxiliaryWindow === true;
        hostHidden = typed.hostHidden === true;
        occluded = isDocumentOccluded(document.visibilityState);
        if (!hostHidden && !occluded) {
          detachedByStall = false;
          requireUserSignalToRestore = false;
          lastAutoRestoreAt = 0;
        }
        syncDetachedAttribute();
        syncWatchdog();
      })
      .catch(() => undefined);
  };

  window.addEventListener(
    'visibilitychange',
    () => {
      resyncOcclusion();
      if (document.visibilityState === 'visible') queryState();
    },
    {
      capture: true,
      passive: true,
    },
  );
  window.addEventListener('pageshow', resyncOcclusion, { passive: true });

  const recoverOnInteraction = (event: Event): void => {
    if (
      event.isTrusted &&
      document.documentElement?.hasAttribute('data-host-hidden')
    ) {
      queryState();
    }
  };
  window.addEventListener('pointerdown', recoverOnInteraction, {
    capture: true,
    passive: true,
  });
  window.addEventListener('keydown', recoverOnInteraction, {
    capture: true,
    passive: true,
  });

  queryState();
}

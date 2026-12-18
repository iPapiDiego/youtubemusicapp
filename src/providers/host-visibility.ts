/**
 * Pure decisions behind the single "the window is not visible" signal.
 *
 * Three things make the player invisible to the user:
 * - the host window is minimized or hidden (main process events),
 * - the window is covered by another window or a full-screen app
 *   (macOS occlusion), which only Chromium knows about, and it reports it
 *   through `document.visibilityState === 'hidden'` — but only while the
 *   renderer's background throttling is on (with it off Chromium never hides
 *   the page, see `decideBackgroundThrottling`),
 * - the video surface was detached because the compositor stopped
 *   presenting frames while an auxiliary window (PiP / full-screen lyrics)
 *   mirrors the video.
 *
 * Everything that pauses when "hidden" hangs from the two attributes derived
 * here (`data-host-hidden` and `data-video-surface-detached`), so the
 * occluded case reaches the CSS pause, the background shader and the lyrics
 * through the same path as minimize / hide.
 */

/** Only `hidden` counts: `visible` (and anything unexpected) is "can be seen". */
export const isDocumentOccluded = (
  visibilityState: string | null | undefined,
): boolean => visibilityState === 'hidden';

export interface SurfaceFlagsInput {
  /** Main process says the window is minimized or hidden. */
  hostHidden: boolean;
  /** Chromium says the page is hidden (covered by another window/app). */
  occluded: boolean;
  /** The compositor stalled while an auxiliary window needs the video. */
  detachedByStall: boolean;
}

export interface SurfaceFlags {
  /** The window cannot be seen by the user, for any reason. */
  notVisible: boolean;
  /** Value of `data-host-hidden` (pauses CSS animations). */
  hostHiddenAttr: boolean;
  /** Value of `data-video-surface-detached`. */
  detached: boolean;
}

export const deriveSurfaceFlags = (input: SurfaceFlagsInput): SurfaceFlags => {
  const notVisible = input.hostHidden || input.occluded;
  return {
    notVisible,
    hostHiddenAttr: notVisible,
    detached: notVisible || input.detachedByStall,
  };
};

export interface ThrottlingPolicyInput {
  /**
   * `options.backgroundThrottling === true`: the user asked for Chromium's
   * throttling all the time (the window was created that way).
   */
  forcedByUser: boolean;
  /**
   * Hidden-window saving is on. A config kill switch
   * (`options.hiddenThrottling === false`) restores the old "never throttle".
   */
  hiddenSavingEnabled: boolean;
  /** PiP or full-screen lyrics window open: they mirror the main video. */
  hasAuxiliaryWindow: boolean;
  /** The window has been shown at least once (startup loads unthrottled). */
  shownOnce: boolean;
}

/**
 * Whether Chromium's background throttling should be on for the main window.
 *
 * Throttling only bites while the page is not visible, so keeping it on while
 * the window is visible costs nothing — and it must be on already when the
 * window gets covered, because that is the only way Chromium tells the page.
 * It stays off: while an auxiliary window needs the main surface alive
 * (captureStream pulls frames from it), and until the first show so the
 * initial YouTube Music load is not slowed down.
 */
export const decideBackgroundThrottling = (
  input: ThrottlingPolicyInput,
): boolean => {
  if (input.forcedByUser) return true;
  if (!input.hiddenSavingEnabled) return false;
  if (input.hasAuxiliaryWindow) return false;
  return input.shownOnce;
};

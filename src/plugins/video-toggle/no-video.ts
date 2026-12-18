/**
 * Logic for the "no video clip" mode of the video-toggle plugin. Everything in
 * this file is pure (no DOM, no Electron) so it can be unit-tested.
 *
 * The mode never touches the <video> element, MediaSource/SourceBuffers or the
 * network: it asks YouTube Music for its native Song mode, hides the video
 * surface with CSS, and as a last resort asks for the lowest offered quality.
 */

/** Attribute set on <html> so other views (Better Lyrics PiP / lyrics window) show artwork. */
export const NO_VIDEO_ATTR = 'data-glassy-no-video';
/** Class set on <body> that hides the video surface and the custom switch. */
export const NO_VIDEO_BODY_CLASS = 'video-toggle-no-video';
/** Marker stored in the plugin config once the one-time migration ran. */
export const NO_VIDEO_MIGRATED_KEY = 'noVideoMigrated';

export type VideoToggleMode = 'custom' | 'native' | 'disabled';

export interface NoVideoConfig {
  noVideo?: boolean;
  forceHide?: boolean;
  mode?: VideoToggleMode;
}

/** Minimal view of the native `ytmusic-av-toggle` element. */
export interface AvToggleLike {
  hasAttribute(name: string): boolean;
  getAttribute(name: string): string | null;
}

export interface AvToggleSnapshot {
  present: boolean;
  /** The selected item has a Song/Video alternative and the toggle is enabled. */
  canSwitch: boolean;
  videoSelected: boolean;
}

const AV_HAS_VIDEO_ATTR = 'selected-item-has-video';
const AV_DISABLED_ATTR = 'toggle-disabled';
const AV_VIDEO_SELECTED_ATTR = 'is-video-playback-mode-selected';

export function snapshotAvToggle(toggle: AvToggleLike | null): AvToggleSnapshot {
  if (!toggle) return { present: false, canSwitch: false, videoSelected: false };
  return {
    present: true,
    canSwitch:
      toggle.hasAttribute(AV_HAS_VIDEO_ATTR) &&
      !toggle.hasAttribute(AV_DISABLED_ATTR),
    videoSelected: toggle.getAttribute(AV_VIDEO_SELECTED_ATTR) === 'true',
  };
}

export const isNoVideo = (config: NoVideoConfig | null | undefined): boolean =>
  config?.noVideo === true;

/** No-video mode always runs the custom (CSS driven) path, whatever the saved mode is. */
export const effectiveMode = (config: NoVideoConfig): VideoToggleMode =>
  isNoVideo(config) ? 'custom' : (config.mode ?? 'custom');

export interface TrackSnapshot {
  musicVideoType?: string | null;
  isLive?: boolean;
  isAd?: boolean;
}

export interface NoVideoPlan {
  /** Click the native "Song" button (once per track). */
  clickSong: boolean;
  /** Ask the player for the lowest offered quality (video-only content). */
  lowQuality: boolean;
}

export const NO_PLAN: NoVideoPlan = { clickSong: false, lowQuality: false };

/**
 * Phase B decision. Prefer the native Song mode when YouTube Music offers it;
 * if the content is video-only, fall back to the lowest quality.
 *
 * @param alreadyClicked the Song button was already pressed for this track
 * @param settled        the toggle had time to refresh for this track; only then
 *                       can "no alternative offered" be told from "not loaded yet"
 */
export function planNoVideo(
  config: NoVideoConfig,
  track: TrackSnapshot,
  toggle: AvToggleSnapshot,
  alreadyClicked: boolean,
  settled: boolean,
): NoVideoPlan {
  if (!isNoVideo(config) || track.isAd) return NO_PLAN;

  if (toggle.canSwitch && toggle.videoSelected && !alreadyClicked) {
    return { clickSong: true, lowQuality: false };
  }

  // Official audio tracks have no video to reduce.
  if (track.musicVideoType === 'MUSIC_VIDEO_TYPE_ATV') return NO_PLAN;
  if (track.isLive || !settled) return NO_PLAN;

  // Still showing video: either there is no Song alternative or the click had no effect.
  const stillVideo = !toggle.present || !toggle.canSwitch || toggle.videoSelected;
  return { clickSong: false, lowQuality: stillVideo };
}

const QUALITY_RANK: Record<string, number> = {
  tiny: 144,
  small: 240,
  medium: 360,
  large: 480,
  hd720: 720,
  hd1080: 1080,
  hd1440: 1440,
  hd2160: 2160,
  hd2880: 2880,
  hd4320: 4320,
  highres: 8000,
};

/** Lowest offered level; `auto` and unknown names are never picked. */
export function pickLowestQuality(available: readonly string[]): string | null {
  let best: string | null = null;
  let bestRank = Number.POSITIVE_INFINITY;
  for (const level of available) {
    const rank = QUALITY_RANK[level];
    if (rank !== undefined && rank < bestRank) {
      best = level;
      bestRank = rank;
    }
  }
  return best;
}

/** Whether a quality request is still needed (avoid redundant API calls). */
export function needsQualityChange(
  current: string | null | undefined,
  target: string | null,
): boolean {
  return target !== null && current !== target;
}

import { expect, test } from '@playwright/test';

import {
  effectiveMode,
  needsQualityChange,
  pickLowestQuality,
  planNoVideo,
  snapshotAvToggle,
  NO_PLAN,
} from './no-video';

const on = { noVideo: true };
const attrs = (map: Record<string, string>) => ({
  hasAttribute: (n: string) => n in map,
  getAttribute: (n: string) => map[n] ?? null,
});
const switchable = snapshotAvToggle(
  attrs({
    'selected-item-has-video': '',
    'is-video-playback-mode-selected': 'true',
  }),
);

test('snapshotAvToggle reads the native toggle state', () => {
  expect(snapshotAvToggle(null)).toEqual({
    present: false,
    canSwitch: false,
    videoSelected: false,
  });
  expect(switchable).toEqual({ present: true, canSwitch: true, videoSelected: true });
  expect(
    snapshotAvToggle(
      attrs({ 'selected-item-has-video': '', 'toggle-disabled': '' }),
    ).canSwitch,
  ).toBe(false);
  expect(snapshotAvToggle(attrs({})).canSwitch).toBe(false);
});

test('effectiveMode forces the custom path in no-video mode', () => {
  expect(effectiveMode({ noVideo: true, mode: 'native' })).toBe('custom');
  expect(effectiveMode({ noVideo: true, mode: 'disabled' })).toBe('custom');
  expect(effectiveMode({ noVideo: false, mode: 'native' })).toBe('native');
  expect(effectiveMode({ noVideo: false })).toBe('custom');
});

test('planNoVideo does nothing when the mode is off or an ad plays', () => {
  expect(planNoVideo({ noVideo: false }, {}, switchable, false, true)).toEqual(NO_PLAN);
  expect(planNoVideo(on, { isAd: true }, switchable, false, true)).toEqual(NO_PLAN);
});

test('planNoVideo prefers the native Song mode, once per track', () => {
  expect(planNoVideo(on, {}, switchable, false, false)).toEqual({
    clickSong: true,
    lowQuality: false,
  });
  // Already clicked: never click again (no loops), wait for the toggle to settle.
  expect(planNoVideo(on, {}, switchable, true, false)).toEqual(NO_PLAN);
});

test('planNoVideo falls back to lowest quality only for settled video-only content', () => {
  const noAlternative = snapshotAvToggle(attrs({}));
  expect(planNoVideo(on, {}, noAlternative, false, false)).toEqual(NO_PLAN);
  expect(planNoVideo(on, {}, noAlternative, false, true)).toEqual({
    clickSong: false,
    lowQuality: true,
  });
  // Click had no effect after settling: still video, fall back.
  expect(planNoVideo(on, {}, switchable, true, true).lowQuality).toBe(true);
});

test('planNoVideo skips quality for ATV, live and song mode', () => {
  const noAlternative = snapshotAvToggle(attrs({}));
  expect(
    planNoVideo(on, { musicVideoType: 'MUSIC_VIDEO_TYPE_ATV' }, noAlternative, false, true),
  ).toEqual(NO_PLAN);
  expect(planNoVideo(on, { isLive: true }, noAlternative, false, true)).toEqual(NO_PLAN);
  const songMode = snapshotAvToggle(
    attrs({
      'selected-item-has-video': '',
      'is-video-playback-mode-selected': 'false',
    }),
  );
  expect(planNoVideo(on, {}, songMode, true, true)).toEqual(NO_PLAN);
});

test('pickLowestQuality picks the smallest offered level, never auto', () => {
  expect(pickLowestQuality(['hd1080', 'large', 'tiny', 'auto'])).toBe('tiny');
  expect(pickLowestQuality(['auto', 'hd720', 'medium'])).toBe('medium');
  expect(pickLowestQuality(['highres', 'hd2160'])).toBe('hd2160');
  expect(pickLowestQuality(['auto'])).toBeNull();
  expect(pickLowestQuality(['mystery'])).toBeNull();
  expect(pickLowestQuality([])).toBeNull();
});

test('needsQualityChange avoids redundant requests', () => {
  expect(needsQualityChange('hd720', 'tiny')).toBe(true);
  expect(needsQualityChange('tiny', 'tiny')).toBe(false);
  expect(needsQualityChange('tiny', null)).toBe(false);
});

import { expect, test } from '@playwright/test';

import {
  LYRICS_API_ORIGIN,
  PRECONNECT_MIN_INTERVAL_MS,
  shouldPreconnect,
} from './lyrics-preconnect';

test('the lyrics API origin and the 30 s minimum are fixed', () => {
  expect(LYRICS_API_ORIGIN).toBe('https://lyrics.api.dacubeking.com');
  expect(PRECONNECT_MIN_INTERVAL_MS).toBe(30_000);
});

test('the first preconnect is allowed when the window is visible and the extension is loaded', () => {
  expect(shouldPreconnect(1_000, null, false, true)).toBe(true);
});

test('no preconnect while the window is hidden', () => {
  expect(shouldPreconnect(1_000, null, true, true)).toBe(false);
  expect(shouldPreconnect(100_000, 1_000, true, true)).toBe(false);
});

test('no preconnect when the lyrics extension is not loaded', () => {
  expect(shouldPreconnect(1_000, null, false, false)).toBe(false);
  expect(shouldPreconnect(100_000, 1_000, false, false)).toBe(false);
});

test('the minimum interval is 30 seconds, counted from the last preconnect', () => {
  expect(shouldPreconnect(30_999, 1_000, false, true)).toBe(false);
  expect(shouldPreconnect(31_000, 1_000, false, true)).toBe(true);
  expect(shouldPreconnect(31_001, 1_000, false, true)).toBe(true);
});

test('a clock that moves backwards does not allow another preconnect', () => {
  expect(shouldPreconnect(500, 1_000, false, true)).toBe(false);
});

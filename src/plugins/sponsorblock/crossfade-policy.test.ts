import { expect, test } from '@playwright/test';

import { applySegmentSkips, segmentAction } from './crossfade-policy';

test('preserves a segment ending with the song only for crossfade type 2', () => {
  expect(segmentAction([185, 201.5], 186, 202, true, false)).toBe('ignore');
  expect(segmentAction([185, 201.5], 186, 202, false, false)).toBe('skip');
});

test('defers an intro during the handoff and skips it afterwards if still inside', () => {
  expect(segmentAction([0, 27.9], 1, 200, true, true)).toBe('defer');
  expect(segmentAction([0, 27.9], 8, 200, true, false)).toBe('skip');
  expect(segmentAction([0, 27.9], 30, 200, true, false)).toBe('ignore');
  expect(segmentAction([0, 27.9], 1, 200, false, false)).toBe('skip');
});

test('a deferred intro is applied once after the transition ends', () => {
  let position = 1;
  let seeks = 0;
  const player = {
    duration: 200,
    get currentTime() { return position; },
    set currentTime(value: number) { position = value; seeks++; },
  };
  applySegmentSkips(player, [[0, 27.9]], true, true);
  expect(seeks).toBe(0);
  applySegmentSkips(player, [[0, 27.9]], true, false);
  applySegmentSkips(player, [[0, 27.9]], true, false);
  expect(position).toBe(27.9);
  expect(seeks).toBe(1);
});

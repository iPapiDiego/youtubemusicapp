import { expect, test } from '@playwright/test';

import { applySegmentSkips, TransitionSegments } from './crossfade-policy';

test('an intro encountered in the mix plays through, but can be skipped on re-entry', () => {
  const tracker = new TransitionSegments();
  const player = { currentTime: 1, duration: 200 };
  const segments: [number, number][] = [[0, 27.9], [40, 50]];
  applySegmentSkips(player, segments, true, true, undefined, tracker, 'next');
  player.currentTime = 8.65;
  applySegmentSkips(player, segments, true, false, undefined, tracker, 'next');
  expect(player.currentTime).toBe(8.65);
  player.currentTime = 30;
  applySegmentSkips(player, segments, true, false, undefined, tracker, 'next');
  player.currentTime = 1;
  applySegmentSkips(player, segments, true, false, undefined, tracker, 'next');
  expect(player.currentTime).toBe(27.9);
  player.currentTime = 41;
  applySegmentSkips(player, segments, true, false, undefined, tracker, 'next');
  expect(player.currentTime).toBe(50);
});

test('a cancelled mix does not skip the abandoned intro or affect another track', () => {
  const tracker = new TransitionSegments();
  const player = { currentTime: 1.877, duration: 200 };
  const segments: [number, number][] = [[0, 27.9]];
  applySegmentSkips(player, segments, true, true, undefined, tracker, 'old');
  applySegmentSkips(player, segments, true, false, undefined, tracker, 'old');
  expect(player.currentTime).toBe(1.877);
  player.currentTime = 1;
  applySegmentSkips(player, segments, true, false, undefined, tracker, 'new');
  expect(player.currentTime).toBe(27.9);
});

test('segments arriving after the mix still preserve an intro encountered during it', () => {
  const tracker = new TransitionSegments();
  const player = { currentTime: 1, duration: 200 };
  applySegmentSkips(player, [], true, true, undefined, tracker, 'next', false);
  player.currentTime = 8;
  applySegmentSkips(player, [], true, false, undefined, tracker, 'next', false);
  applySegmentSkips(player, [[0, 27.9]], true, false, undefined, tracker, 'next', true);
  expect(player.currentTime).toBe(8);
});

test('the copy position prevents an intro skip even without video time updates', () => {
  const tracker = new TransitionSegments();
  tracker.observe('next', 8.65, true);
  const player = { currentTime: 8.65, duration: 200 };
  applySegmentSkips(player, [[0, 27.9]], true, false, undefined, tracker, 'next');
  expect(player.currentTime).toBe(8.65);
});

test('a user rewind inside the intro makes that segment skippable again', () => {
  const tracker = new TransitionSegments();
  const player = { currentTime: 1, duration: 200 };
  const segments: [number, number][] = [[0, 27.9]];
  applySegmentSkips(player, segments, true, true, undefined, tracker, 'next');
  player.currentTime = 8.65;
  applySegmentSkips(player, segments, true, false, undefined, tracker, 'next');
  expect(player.currentTime).toBe(8.65);
  tracker.noteUserSeek();
  player.currentTime = 0.5;
  applySegmentSkips(player, segments, true, false, undefined, tracker, 'next');
  expect(player.currentTime).toBe(27.9);
});

import { expect, test } from '@playwright/test';

import { Type2Engine } from './handoff';
import { readyForAlignment, watchLateReload } from './incoming-stability';

import type { CrossfadeAudioGraph } from './audio-graph';

test('the incoming copy completes its fade before alignment, including without reload', () => {
  expect(readyForAlignment(0.5, 8000, null)).toBe(false);
  expect(readyForAlignment(7.9, 8000, null)).toBe(false);
  expect(readyForAlignment(8, 8000, null)).toBe(true);
  expect(readyForAlignment(3, 1000, null)).toBe(false);
  expect(readyForAlignment(3.5, 1000, null)).toBe(true);
});

test('a reload before handover restarts the quiet period', () => {
  expect(readyForAlignment(8.1, 8000, 0.2)).toBe(false);
  expect(readyForAlignment(8.6, 8000, 0.7)).toBe(true);
});

test('the engine leaves the copy in control across an incoming reload', () => {
  const engine = new Type2Engine(
    () => Promise.resolve(undefined),
    { info() {}, warn() {}, error() {}, debug() {} },
    {} as CrossfadeAudioGraph,
  );
  class Video extends EventTarget {
    currentTime = 1;
    paused = false;
    seeking = false;
    readyState = 4;
  }
  const video = new Video();
  const context = { currentTime: 11 };
  let seeks = 0;
  Object.assign(engine, {
    active: true,
    advanced: true,
    context,
    startInAt: 10,
    headDuration: 60,
    inSource: {},
    opts: {
      currentTrackId: 'old', expectedNextId: 'next', fadeInMs: 8000,
      getCurrentVideoId: () => 'next', getPlayerVideo: () => video, useGraph: false,
    },
    seekPlayerTo: () => { seeks++; },
  });
  engine.onIncomingTick();
  expect(seeks).toBe(0);
  context.currentTime = 13;
  video.dispatchEvent(new Event('emptied'));
  engine.onIncomingTick();
  expect(seeks).toBe(0);
  context.currentTime = 18;
  engine.onIncomingTick();
  expect(seeks).toBe(1);
});

test('a late reload restores the expected position once and respects cancellation', () => {
  let now = 0;
  let id = 'next';
  class Video extends EventTarget {
    currentTime = 5;
    paused = false;
    seeking = false;
  }
  const video = new Video();
  const cancel = watchLateReload(video as unknown as HTMLVideoElement, 'next', () => id, () => now, 0.45);
  now = 500;
  video.currentTime = 5.5;
  video.dispatchEvent(new Event('timeupdate'));
  now = 600;
  video.currentTime = 0;
  video.dispatchEvent(new Event('emptied'));
  now = 900;
  video.currentTime = 0.45;
  video.dispatchEvent(new Event('seeked'));
  expect(video.currentTime).toBeCloseTo(5.9, 5);
  video.currentTime = 1;
  video.dispatchEvent(new Event('emptied'));
  video.dispatchEvent(new Event('seeked'));
  expect(video.currentTime).toBe(1);
  cancel();
  id = 'different';
});

test('a track change or user cancellation prevents recovery seeks', () => {
  let id = 'next';
  class Video extends EventTarget { currentTime = 5; paused = false; seeking = false; }
  const video = new Video();
  const cancel = watchLateReload(video as unknown as HTMLVideoElement, 'next', () => id, () => 0);
  video.dispatchEvent(new Event('emptied'));
  id = 'other';
  video.currentTime = 0;
  video.dispatchEvent(new Event('seeked'));
  expect(video.currentTime).toBe(0);
  cancel();
});

test('cancellation during a reload preserves a user-selected position', () => {
  class Video extends EventTarget { currentTime = 5; paused = false; seeking = false; }
  const video = new Video();
  const cancel = watchLateReload(video as unknown as HTMLVideoElement, 'next', () => 'next', () => 0);
  video.dispatchEvent(new Event('emptied'));
  cancel();
  video.currentTime = 2;
  video.dispatchEvent(new Event('seeked'));
  expect(video.currentTime).toBe(2);
});

test('a normal external seek updates the position protected against a later reload', () => {
  let now = 0;
  class Video extends EventTarget { currentTime = 1; paused = false; seeking = false; }
  const video = new Video();
  const cancel = watchLateReload(video as unknown as HTMLVideoElement, 'next', () => 'next', () => now, 1);
  video.dispatchEvent(new Event('seeking'));
  video.currentTime = 27.9;
  video.dispatchEvent(new Event('seeked'));
  now = 1000;
  video.dispatchEvent(new Event('emptied'));
  video.currentTime = 27.9;
  video.dispatchEvent(new Event('seeked'));
  expect(video.currentTime).toBeCloseTo(28.9, 4);
  cancel();
});

test('a reload does not undo a forward seek that already reached a later position', () => {
  class Video extends EventTarget { currentTime = 5; paused = false; seeking = false; }
  const video = new Video();
  const cancel = watchLateReload(video as unknown as HTMLVideoElement, 'next', () => 'next', () => 1000);
  video.dispatchEvent(new Event('emptied'));
  video.currentTime = 30;
  video.dispatchEvent(new Event('seeked'));
  expect(video.currentTime).toBe(30);
  cancel();
});

test('a different backward seek during reload is not mistaken for the old alignment', () => {
  class Video extends EventTarget { currentTime = 10; paused = false; seeking = false; }
  const video = new Video();
  const cancel = watchLateReload(video as unknown as HTMLVideoElement, 'next', () => 'next', () => 1000, 8);
  video.dispatchEvent(new Event('emptied'));
  video.currentTime = 3;
  video.dispatchEvent(new Event('seeked'));
  expect(video.currentTime).toBe(3);
  cancel();
});

test('a seek to the beginning is not overwritten when the previous target was elsewhere', () => {
  class Video extends EventTarget { currentTime = 10; paused = false; seeking = false; }
  const video = new Video();
  const cancel = watchLateReload(video as unknown as HTMLVideoElement, 'next', () => 'next', () => 1000, 8);
  video.dispatchEvent(new Event('emptied'));
  video.currentTime = 0;
  video.dispatchEvent(new Event('seeked'));
  expect(video.currentTime).toBe(0);
  cancel();
});

test('a reload that returns to the previous alignment is corrected', () => {
  class Video extends EventTarget { currentTime = 10; paused = false; seeking = false; }
  const video = new Video();
  const cancel = watchLateReload(video as unknown as HTMLVideoElement, 'next', () => 'next', () => 1000, 8);
  video.dispatchEvent(new Event('emptied'));
  video.currentTime = 8;
  video.dispatchEvent(new Event('seeked'));
  expect(video.currentTime).toBe(10);
  cancel();
});

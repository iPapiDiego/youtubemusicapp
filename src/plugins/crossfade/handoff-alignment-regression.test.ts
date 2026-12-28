import { expect, test } from '@playwright/test';

import { Type2Engine } from './handoff';

import type { CrossfadeAudioGraph } from './audio-graph';

test('does not hand the incoming copy to a player still seconds behind', () => {
  const graph = {} as CrossfadeAudioGraph;
  const engine = new Type2Engine(
    () => Promise.resolve(undefined),
    { info() {}, warn() {}, error() {}, debug() {} },
    graph,
  );
  let handedOver = false;
  const video = {
    paused: false,
    seeking: false,
    currentTime: 1,
    addEventListener() {},
    removeEventListener() {},
  };
  Object.assign(engine, {
    active: true,
    advanced: true,
    context: { currentTime: 18 },
    startInAt: 10,
    headDuration: 60,
    inSource: {},
    alignSeeks: 3,
    opts: {
      currentTrackId: 'old',
      expectedNextId: 'next',
      getCurrentVideoId: () => 'next',
      getPlayerVideo: () => video,
      useGraph: false,
    },
    handOver: () => {
      handedOver = true;
    },
  });

  engine.onIncomingTick();

  expect(handedOver, 'copy is at 8 s while the player is still at 1 s').toBe(
    false,
  );
});

test('keeps the copy while the incoming player is buffering', () => {
  const engine = new Type2Engine(
    () => Promise.resolve(undefined),
    { info() {}, warn() {}, error() {}, debug() {} },
    {} as CrossfadeAudioGraph,
  );
  let handedOver = false;
  Object.assign(engine, {
    active: true,
    advanced: true,
    context: { currentTime: 18 },
    startInAt: 10,
    headDuration: 60,
    inSource: {},
    alignSeeks: 1,
    opts: {
      currentTrackId: 'old',
      expectedNextId: 'next',
      getCurrentVideoId: () => 'next',
      getPlayerVideo: () => ({ paused: false, seeking: false, readyState: 2, currentTime: 8 }),
      useGraph: false,
    },
    handOver: () => { handedOver = true; },
  });
  engine.onIncomingTick();
  expect(handedOver).toBe(false);
});

test('when the copy is almost exhausted, hands over once even if seeking', () => {
  const engine = new Type2Engine(
    () => Promise.resolve(undefined),
    { info() {}, warn() {}, error() {}, debug() {} },
    {} as CrossfadeAudioGraph,
  );
  let handovers = 0;
  Object.assign(engine, {
    active: true,
    advanced: true,
    context: { currentTime: 69.5 },
    startInAt: 10,
    headDuration: 60,
    inSource: {},
    alignSeeks: 3,
    opts: {
      currentTrackId: 'old',
      expectedNextId: 'next',
      getCurrentVideoId: () => 'next',
      getPlayerVideo: () => ({ paused: false, seeking: true, readyState: 2, currentTime: 1 }),
      useGraph: false,
    },
    handOver: () => {
      handovers++;
      Object.assign(engine, { handedOver: true });
    },
  });
  engine.onIncomingTick();
  engine.onIncomingTick();
  expect(handovers).toBe(1);
});

test('backs off repeated seeks when the player cannot reach the copy', () => {
  const engine = new Type2Engine(
    () => Promise.resolve(undefined),
    { info() {}, warn() {}, error() {}, debug() {} },
    {} as CrossfadeAudioGraph,
  );
  const context = { currentTime: 18 };
  let seeks = 0;
  Object.assign(engine, {
    active: true,
    advanced: true,
    context,
    startInAt: 10,
    headDuration: 60,
    inSource: {},
    opts: {
      currentTrackId: 'old',
      expectedNextId: 'next',
      getCurrentVideoId: () => 'next',
      getPlayerVideo: () => ({ paused: false, seeking: false, readyState: 4, currentTime: 1 }),
      useGraph: false,
    },
    seekPlayerTo: () => { seeks++; },
  });
  engine.onIncomingTick();
  context.currentTime = 18.1;
  engine.onIncomingTick();
  expect(seeks).toBe(1);
  context.currentTime = 18.6;
  engine.onIncomingTick();
  context.currentTime = 19;
  engine.onIncomingTick();
  expect(seeks).toBe(2);
  context.currentTime = 19.7;
  engine.onIncomingTick();
  expect(seeks).toBe(3);
});

test('does not seek again while buffered media is advancing', () => {
  const engine = new Type2Engine(
    () => Promise.resolve(undefined),
    { info() {}, warn() {}, error() {}, debug() {} },
    {} as CrossfadeAudioGraph,
  );
  let seeks = 0;
  Object.assign(engine, {
    active: true,
    advanced: true,
    context: { currentTime: 18 },
    startInAt: 10,
    headDuration: 60,
    inSource: {},
    alignSeeks: 3,
    lastIncomingPosition: 1,
    opts: {
      currentTrackId: 'old',
      expectedNextId: 'next',
      getCurrentVideoId: () => 'next',
      getPlayerVideo: () => ({
        paused: false,
        seeking: false,
        readyState: 4,
        currentTime: 2,
        buffered: { length: 1, start: () => 0, end: () => 30 },
      }),
      useGraph: false,
    },
    seekPlayerTo: () => { seeks++; },
  });
  engine.onIncomingTick();
  expect(seeks).toBe(0);
});

test('rejects a decoded tail whose duration disagrees with the playing video', () => {
  const engine = new Type2Engine(
    () => Promise.resolve(undefined),
    { info() {}, warn() {}, error() {}, debug() {} },
    {} as CrossfadeAudioGraph,
  );
  const context = { currentTime: 0 };
  const oldWindow = globalThis.window;
  Object.assign(globalThis, { window: { __blyricsAudio: {} } });
  try {
    Object.assign(engine, {
      cache: new Map([
        ['old', { fullDuration: 90, tailStart: 30, tail: { duration: 60 } }],
        ['next', { head: { duration: 60 } }],
      ]),
      getContext: () => context,
      ensureTap() {},
      measurePlayerOffset: () => null,
    });
    expect(engine.begin({
      currentTrackId: 'old',
      expectedNextId: 'next',
      video: { currentTime: 82, duration: 100, playbackRate: 1, loop: false },
      duration: 90,
      fadeInMs: 8000,
      fadeOutMs: 8000,
      peak: 1,
      useGraph: true,
    } as never)).toBe(false);
  } finally {
    Object.assign(globalThis, { window: oldWindow });
  }
});

test('does not advance early when no overlap can be scheduled', () => {
  const engine = new Type2Engine(
    () => Promise.resolve(undefined),
    { info() {}, warn() {}, error() {}, debug() {} },
    {} as CrossfadeAudioGraph,
  );
  const oldWindow = globalThis.window;
  Object.assign(globalThis, { window: { __blyricsAudio: {} } });
  try {
    Object.assign(engine, {
      cache: new Map([
        ['old', { fullDuration: 90, tailStart: 30, tail: { duration: 60 } }],
        ['next', { head: { duration: 60 } }],
      ]),
      getContext: () => ({ currentTime: 0 }),
      ensureTap() {},
      measurePlayerOffset: () => null,
    });
    expect(engine.begin({
      currentTrackId: 'old',
      expectedNextId: 'next',
      video: { currentTime: 82, duration: 90, playbackRate: 1, loop: false },
      duration: 90,
      fadeInMs: 0,
      fadeOutMs: 8000,
      peak: 1,
      useGraph: true,
    } as never)).toBe(false);
  } finally {
    Object.assign(globalThis, { window: oldWindow });
  }
});

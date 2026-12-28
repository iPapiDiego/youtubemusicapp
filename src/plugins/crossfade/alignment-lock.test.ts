import { expect, test } from '@playwright/test';

import { Type2Engine } from './handoff';

import type { CrossfadeAudioGraph } from './audio-graph';

function fixture(measurements: (number | null)[]) {
  const engine = new Type2Engine(
    () => Promise.resolve(undefined),
    { info() {}, warn() {}, error() {}, debug() {} },
    {} as CrossfadeAudioGraph,
  );
  class Video extends EventTarget { currentTime = 1; paused = false; seeking = false; readyState = 4; }
  const video = new Video();
  const clock = { currentTime: 18 };
  let handovers = 0;
  let heard = 0;
  const shortHandovers: boolean[] = [];
  Object.assign(engine, {
    active: true, advanced: true, context: clock, startInAt: 10, headDuration: 60, inSource: {},
    opts: { currentTrackId: 'old', expectedNextId: 'next', fadeInMs: 8000,
      getCurrentVideoId: () => 'next', getPlayerVideo: () => video, useGraph: true },
    hearIncoming: () => { heard++; return measurements.shift() ?? null; },
    handOver: (short = false) => { handovers++; shortHandovers.push(short); },
  });
  return { engine, video, clock, handovers: () => handovers, heard: () => heard, shortHandovers };
}

test('waits for 300 ms of video progress after the alignment seek before listening', () => {
  const f = fixture([0.01]);
  f.engine.onIncomingTick();
  expect(f.video.currentTime).toBeCloseTo(8, 5);
  f.video.dispatchEvent(new Event('seeked'));
  f.clock.currentTime = 18.02;
  f.video.currentTime += 0.02;
  f.engine.onIncomingTick();
  expect(f.heard()).toBe(0);
  expect(f.handovers()).toBe(0);
  f.clock.currentTime = 18.35;
  f.video.currentTime += 0.33;
  f.engine.onIncomingTick();
  expect(f.heard()).toBe(1);
  expect(f.handovers()).toBe(1);
});

test('an already aligned player is measured without an unnecessary seek', () => {
  const f = fixture([0.01]);
  f.video.currentTime = 8;
  f.engine.onIncomingTick();
  expect(f.engine.ownsSeek).toBe(false);
  expect(f.handovers()).toBe(0);
  f.clock.currentTime = 18.4;
  f.video.currentTime = 8.4;
  f.engine.onIncomingTick();
  expect(f.handovers()).toBe(1);
});

test('missing seek completion cannot trigger an unmeasured handover', () => {
  const f = fixture([0]);
  Object.assign(f.engine, { alignSeeks: 1, pendingAlignment: null });
  f.video.currentTime = 8;
  f.engine.onIncomingTick();
  expect(f.heard()).toBe(0);
  expect(f.handovers()).toBe(0);
});

test('a 319 ms ear error triggers one correction and never delivers on that same tick', () => {
  const f = fixture([0.319, 0.01]);
  f.engine.onIncomingTick();
  f.video.dispatchEvent(new Event('seeked'));
  f.clock.currentTime = 18.35;
  f.video.currentTime += 0.35;
  f.engine.onIncomingTick();
  expect(f.heard()).toBe(1);
  expect(f.handovers()).toBe(0);
  f.video.dispatchEvent(new Event('seeked'));
  f.clock.currentTime += 0.02;
  f.video.currentTime += 0.02;
  f.engine.onIncomingTick();
  expect(f.heard()).toBe(1);
  expect(f.handovers()).toBe(0);
  f.clock.currentTime += 0.35;
  f.video.currentTime += 0.35;
  f.engine.onIncomingTick();
  expect(f.handovers()).toBe(1);
});

test('a 233 ms leading player is corrected before handover', () => {
  const f = fixture([0.233, 0.015]);
  f.engine.onIncomingTick();
  f.video.dispatchEvent(new Event('seeked'));
  f.clock.currentTime = 18.4;
  f.video.currentTime += 0.4;
  f.engine.onIncomingTick();
  expect(f.video.currentTime).toBeCloseTo(8.167, 4);
  expect(f.handovers()).toBe(0);
  f.video.dispatchEvent(new Event('seeked'));
  f.clock.currentTime = 18.8;
  f.video.currentTime += 0.4;
  f.engine.onIncomingTick();
  expect(f.handovers()).toBe(1);
});

test('unreliable audio learns seek lead from observed player progress', () => {
  const f = fixture([null, null]);
  f.engine.onIncomingTick();
  f.video.dispatchEvent(new Event('seeked'));
  f.clock.currentTime = 18.35;
  f.video.currentTime = 8.45;
  f.engine.onIncomingTick();
  expect(f.video.currentTime).toBeCloseTo(8.25, 4);
  f.video.dispatchEvent(new Event('seeked'));
  f.clock.currentTime = 18.7;
  f.video.currentTime = 8.7;
  f.engine.onIncomingTick();
  expect(f.handovers()).toBe(1);
});

test('after four attempts returns to the best measured correction with a short handover', () => {
  const f = fixture([0.1, 0.2, 0.3, 0.4, 0.12]);
  f.engine.onIncomingTick();
  for (let i = 0; i < 4; i++) {
    f.video.dispatchEvent(new Event('seeked'));
    f.clock.currentTime += 0.4;
    f.video.currentTime += 0.4;
    f.engine.onIncomingTick();
  }
  expect(f.handovers()).toBe(0);
  expect(f.video.currentTime).toBeCloseTo(f.clock.currentTime - 10, 4);
  f.video.dispatchEvent(new Event('seeked'));
  f.clock.currentTime += 0.4;
  f.video.currentTime += 0.4;
  f.engine.onIncomingTick();
  expect(f.shortHandovers).toEqual([true]);
});

test('stops trying after 20 seconds of the incoming copy', () => {
  const f = fixture([]);
  f.engine.onIncomingTick();
  f.video.seeking = true;
  f.clock.currentTime = 30;
  f.engine.onIncomingTick();
  expect(f.shortHandovers).toEqual([true]);
});

test('reloads do not reset the limit on alignment seeks', () => {
  const f = fixture([]);
  f.engine.onIncomingTick();
  for (let i = 0; i < 4; i++) {
    f.video.dispatchEvent(new Event('emptied'));
    f.video.currentTime = 1;
    f.clock.currentTime += 1;
    f.engine.onIncomingTick();
  }
  expect(f.shortHandovers).toEqual([true]);
});

test('near silence is not treated as reliable correlation', () => {
  const engine = new Type2Engine(
    () => Promise.resolve(undefined),
    { info() {}, warn() {}, error() {}, debug() {} },
    {} as CrossfadeAudioGraph,
  );
  const samples = new Float32Array(480000).fill(0.000001);
  Object.assign(engine, {
    context: { currentTime: 8 },
    startInAt: 0,
    tap: {
      fftSize: 16384,
      getFloatTimeDomainData: (capture: Float32Array) => capture.fill(0.000001),
    },
    inSource: {
      buffer: { sampleRate: 48000, length: samples.length, numberOfChannels: 1, getChannelData: () => samples },
    },
  });
  const internals = engine as unknown as { hearIncoming(): number | null };
  expect(internals.hearIncoming()).toBeNull();
});

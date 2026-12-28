import { expect, test } from '@playwright/test';

import { Type2Engine } from './handoff';

import type { CrossfadeAudioGraph } from './audio-graph';

test('current and next requests share a pending decode and retry after failure', async () => {
  let count = 0;
  let finish: ((value: null) => void) | undefined;
  const engine = new Type2Engine(
    () => {
      count++;
      return new Promise((resolve) => { finish = resolve; });
    },
    { info() {}, warn() {}, error() {}, debug() {} },
    {} as CrossfadeAudioGraph,
  );
  Object.assign(engine, { getContext: () => ({ sampleRate: 48000 }) });
  const a = engine.ensureCurrent('same');
  const b = engine.preloadNext('same');
  expect(count).toBe(1);
  finish?.(null);
  expect(await Promise.all([a, b])).toEqual([false, false]);
  const c = engine.ensureCurrent('same');
  expect(count).toBe(2);
  finish?.(null);
  expect(await c).toBe(false);
});

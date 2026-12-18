import { expect, test } from '@playwright/test';

import { Type2Engine } from './handoff';

import type { CrossfadeAudioGraph } from './audio-graph';

type Internals = {
  context: { currentTime: number } | null;
  at(time: number, callback: () => void): void;
  clearTimers(): void;
  pendingAt: unknown[];
};

const createEngine = (
  scheduleTick: (cb: () => void, delayMs: number) => (() => void) | null,
) => {
  const graph = { scheduleTick } as unknown as CrossfadeAudioGraph;
  const engine = new Type2Engine(
    () => Promise.resolve(undefined),
    { info() {}, warn() {}, error() {} } as never,
    graph,
  );
  const internals = engine as unknown as Internals;
  internals.context = { currentTime: 10 };
  return { engine, internals };
};

test.describe('Type2Engine.at', () => {
  test('arms the callback on the audio clock with the remaining delay', () => {
    const armed: { cb: () => void; delayMs: number }[] = [];
    const { internals } = createEngine((cb, delayMs) => {
      armed.push({ cb, delayMs });
      return () => undefined;
    });
    let ran = 0;
    internals.at(10.25, () => {
      ran += 1;
    });
    expect(armed).toHaveLength(1);
    expect(armed[0].delayMs).toBeCloseTo(250, 6);
    expect(ran).toBe(0);
    expect(internals.pendingAt).toHaveLength(1);

    armed[0].cb();
    expect(ran).toBe(1);
    expect(internals.pendingAt).toHaveLength(0);
  });

  test('a time already in the past runs with zero delay', () => {
    let delay = -1;
    const { internals } = createEngine((_cb, delayMs) => {
      delay = delayMs;
      return () => undefined;
    });
    internals.at(9, () => undefined);
    expect(delay).toBe(0);
  });

  test('clearTimers cancels what is still pending', () => {
    let cancelled = 0;
    const { internals } = createEngine(() => () => {
      cancelled += 1;
    });
    internals.at(11, () => undefined);
    internals.at(12, () => undefined);
    internals.clearTimers();
    expect(cancelled).toBe(2);
    expect(internals.pendingAt).toHaveLength(0);
  });

  test('without an audio-clock scheduler it falls back to a timer', async () => {
    const { internals } = createEngine(() => null);
    let ran = 0;
    internals.at(10.02, () => {
      ran += 1;
    });
    expect(ran).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(ran).toBe(1);
    expect(internals.pendingAt).toHaveLength(0);
  });

  test('the fallback timer is cancelled by clearTimers', async () => {
    const { internals } = createEngine(() => null);
    let ran = 0;
    internals.at(10.02, () => {
      ran += 1;
    });
    internals.clearTimers();
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(ran).toBe(0);
  });

  test('does nothing without a context', () => {
    let armed = 0;
    const { internals } = createEngine(() => {
      armed += 1;
      return () => undefined;
    });
    internals.context = null;
    internals.at(11, () => undefined);
    expect(armed).toBe(0);
  });
});

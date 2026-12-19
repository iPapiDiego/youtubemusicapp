import { expect, test } from '@playwright/test';

import {
  createRevealGate,
  isInterfaceReady,
  pollUntilInterfaceReady,
  REVEAL_MAX_WAIT_MS,
} from './reveal-gate';

const setup = (maxWaitMs?: number) => {
  let reveals = 0;
  let nextId = 1;
  const timers = new Map<number, { cb: () => void; ms: number }>();
  const gate = createRevealGate({
    reveal: () => {
      reveals++;
    },
    maxWaitMs,
    setTimer: (cb, ms) => {
      const id = nextId++;
      timers.set(id, { cb, ms });
      return id;
    },
    clearTimer: (handle) => {
      timers.delete(handle as number);
    },
  });
  const fireTimers = () => {
    for (const [id, t] of [...timers]) {
      timers.delete(id);
      t.cb();
    }
  };
  return { gate, timers, fireTimers, reveals: () => reveals };
};

test.describe('createRevealGate', () => {
  test('the signal reveals once and cancels the cap', () => {
    const s = setup();
    s.gate.start();
    expect(s.timers.size).toBe(1);
    s.gate.signal();
    expect(s.reveals()).toBe(1);
    expect(s.timers.size).toBe(0);
    s.gate.signal();
    expect(s.reveals()).toBe(1);
    expect(s.gate.revealed).toBe(true);
  });

  test('the cap reveals when the signal never comes', () => {
    const s = setup();
    s.gate.start();
    expect([...s.timers.values()][0].ms).toBe(REVEAL_MAX_WAIT_MS);
    s.fireTimers();
    expect(s.reveals()).toBe(1);
  });

  test('a signal after the cap is a no-op', () => {
    const s = setup(1234);
    s.gate.start();
    expect([...s.timers.values()][0].ms).toBe(1234);
    s.fireTimers();
    s.gate.signal();
    expect(s.reveals()).toBe(1);
  });

  test('start twice arms a single cap, and nothing arms after reveal', () => {
    const s = setup();
    s.gate.start();
    s.gate.start();
    expect(s.timers.size).toBe(1);
    s.gate.signal();
    s.gate.start();
    expect(s.timers.size).toBe(0);
  });

  test('dispose stops any later reveal', () => {
    const s = setup();
    s.gate.start();
    s.gate.dispose();
    s.gate.signal();
    expect(s.reveals()).toBe(0);
    expect(s.timers.size).toBe(0);
  });
});

test.describe('isInterfaceReady', () => {
  test('true and "other" are ready; the rest is not', () => {
    expect(isInterfaceReady(true)).toBe(true);
    expect(isInterfaceReady('other')).toBe(true);
    expect(isInterfaceReady(false)).toBe(false);
    expect(isInterfaceReady(undefined)).toBe(false);
    expect(isInterfaceReady(null)).toBe(false);
  });
});

test.describe('pollUntilInterfaceReady', () => {
  const flush = () => new Promise((r) => setTimeout(r, 0));

  test('retries until ready, treating errors as not ready, then fires once', async () => {
    const results: (() => unknown)[] = [
      () => false,
      () => {
        throw new Error('navigating');
      },
      () => true,
      () => true,
    ];
    let calls = 0;
    let ready = 0;
    let waits = 0;
    pollUntilInterfaceReady({
      probe: () => Promise.resolve().then(() => results[calls++]()),
      isStopped: () => false,
      onReady: () => {
        ready++;
      },
      wait: () => {
        waits++;
        return Promise.resolve();
      },
    });
    await flush();
    expect(calls).toBe(3);
    expect(waits).toBe(2);
    expect(ready).toBe(1);
  });

  test('stops probing once the gate is done', async () => {
    let calls = 0;
    let stopped = false;
    let ready = 0;
    pollUntilInterfaceReady({
      probe: () => {
        calls++;
        stopped = true;
        return Promise.resolve(true);
      },
      isStopped: () => stopped,
      onReady: () => {
        ready++;
      },
      wait: () => Promise.resolve(),
    });
    await flush();
    expect(calls).toBe(1);
    expect(ready).toBe(0);
  });
});

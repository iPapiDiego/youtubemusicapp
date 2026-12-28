import { expect, test } from '@playwright/test';

import { createIdleCloser } from './idle-closer';

const fakeClock = () => {
  let now = 0;
  let next = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    clock: {
      setTimeout: (fn: () => void, ms: number) => {
        timers.set(++next, { at: now + ms, fn });
        return next;
      },
      clearTimeout: (id: unknown) => {
        timers.delete(id as number);
      },
    },
    advance: (ms: number) => {
      now += ms;
      for (const [id, timer] of timers) {
        if (timer.at > now) continue;
        timers.delete(id);
        timer.fn();
      }
    },
  };
};

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
};

const setup = () => {
  const { clock, advance } = fakeClock();
  let closed = 0;
  const idle = createIdleCloser(() => closed++, 1000, clock);
  return { idle, advance, closed: () => closed };
};

test('cierra al cumplirse el plazo sin uso', async () => {
  const { idle, advance, closed } = setup();
  await idle.run(async () => {});
  advance(999);
  expect(closed()).toBe(0);
  advance(1);
  expect(closed()).toBe(1);
});

test('nunca cierra a mitad de una llamada, aunque falle', async () => {
  const { idle, advance, closed } = setup();
  const first = deferred();
  const running = idle.run(() => first.promise);
  advance(5000);
  expect(closed()).toBe(0);
  first.resolve();
  await running;
  await expect(
    idle.run(() => Promise.reject(new Error('x'))),
  ).rejects.toThrow('x');
  advance(1000);
  expect(closed()).toBe(1);
});

test('con dos llamadas espera a la última y una nueva reinicia el plazo', async () => {
  const { idle, advance, closed } = setup();
  const slow = deferred();
  const running = idle.run(() => slow.promise);
  await idle.run(async () => {});
  advance(5000);
  expect(closed()).toBe(0);
  slow.resolve();
  await running;
  advance(600);
  await idle.run(async () => {});
  advance(600);
  expect(closed()).toBe(0);
  advance(400);
  expect(closed()).toBe(1);
});

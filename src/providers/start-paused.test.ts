import { expect, test } from '@playwright/test';

import {
  createStartPausedGuard,
  START_PAUSED_MAX_MS,
  START_PAUSED_SETTLE_MS,
} from './start-paused';

const setup = (initiallyDone = false) => {
  let done = initiallyDone;
  let pauses = 0;
  let nextId = 1;
  const timers = new Map<number, { cb: () => void; ms: number }>();
  const guard = createStartPausedGuard({
    pause: () => {
      pauses++;
    },
    isDone: () => done,
    markDone: () => {
      done = true;
    },
    setTimer: (cb, ms) => {
      const id = nextId++;
      timers.set(id, { cb, ms });
      return id;
    },
    clearTimer: (handle) => {
      timers.delete(handle as number);
    },
  });
  const fire = (ms: number) => {
    for (const [id, t] of [...timers]) {
      if (t.ms === ms) {
        timers.delete(id);
        t.cb();
      }
    }
  };
  return {
    guard,
    fire,
    get pauses() {
      return pauses;
    },
    get done() {
      return done;
    },
  };
};

test.describe('start paused guard', () => {
  test('first dataloaded pauses once and marks the session done', () => {
    const s = setup();
    s.guard.onDataLoaded();
    expect(s.pauses).toBe(1);
    expect(s.guard.phase).toBe('enforcing');
    expect(s.done).toBe(true);
  });

  test('later dataloaded events (next/previous/queue) never pause', () => {
    const s = setup();
    s.guard.onDataLoaded();
    s.fire(START_PAUSED_SETTLE_MS);
    expect(s.guard.phase).toBe('released');
    s.guard.onDataLoaded();
    s.guard.onPlayAttempt();
    expect(s.pauses).toBe(1);
  });

  test('re-pauses autoplay while enforcing and extends the settle window', () => {
    const s = setup();
    s.guard.onDataLoaded();
    s.guard.onPlayAttempt();
    s.guard.onPlayAttempt();
    expect(s.pauses).toBe(3);
    expect(s.guard.phase).toBe('enforcing');
  });

  test('a user gesture releases the guard so play is not blocked', () => {
    const s = setup();
    s.guard.onDataLoaded();
    s.guard.onUserIntent();
    s.guard.onPlayAttempt();
    expect(s.guard.phase).toBe('released');
    expect(s.pauses).toBe(1);
  });

  test('hard cap releases even if playback keeps being attempted', () => {
    const s = setup();
    s.guard.onDataLoaded();
    s.fire(START_PAUSED_MAX_MS);
    s.guard.onPlayAttempt();
    expect(s.guard.phase).toBe('released');
    expect(s.pauses).toBe(1);
  });

  test('a user choice before the first song disables the guard', () => {
    const s = setup();
    s.guard.onUserIntent();
    s.guard.onDataLoaded();
    expect(s.pauses).toBe(0);
    expect(s.guard.phase).toBe('released');
  });

  test('a page reload in the same session (flag set) does not pause again', () => {
    const s = setup(true);
    s.guard.onDataLoaded();
    expect(s.pauses).toBe(0);
    expect(s.guard.phase).toBe('released');
  });

  test('play attempts before the first dataloaded are ignored', () => {
    const s = setup();
    s.guard.onPlayAttempt();
    expect(s.pauses).toBe(0);
  });
});

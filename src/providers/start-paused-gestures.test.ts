import { expect, test } from '@playwright/test';

import {
  createStartPausedGuard,
  isPlaybackGesture,
  PLAYBACK_GESTURE_SELECTOR,
  type GestureEventLike,
} from './start-paused';

const SELECTORS = PLAYBACK_GESTURE_SELECTOR.split(', ');

/** Fake element: matches a selector if it is one of the listed selectors. */
const el = (matchesSelectors: string[], extra: object = {}) => ({
  matches: (selector: string) =>
    selector.split(', ').some((s) => matchesSelectors.includes(s)),
  ...extra,
});

const click = (...path: object[]): GestureEventLike => ({
  type: 'pointerdown',
  target: path[0],
  composedPath: () => path,
});
const key = (k: string, target: object, extra: object = {}): GestureEventLike => ({
  type: 'keydown',
  key: k,
  target,
  composedPath: () => [target],
  ...extra,
});

test.describe('isPlaybackGesture', () => {
  test('clicks on the window, nav bar or search box are not playback', () => {
    expect(isPlaybackGesture(click(el([]), el(['body'])))).toBe(false);
    expect(isPlaybackGesture(click(el(['ytmusic-search-box'])))).toBe(false);
  });

  test('clicks inside the player bar, play buttons and song rows are playback', () => {
    for (const s of SELECTORS) {
      expect(isPlaybackGesture(click(el(['span']), el([s])))).toBe(true);
    }
  });

  test('Space, k and MediaPlayPause outside editable fields are playback', () => {
    const body = el([], { tagName: 'BODY' });
    expect(isPlaybackGesture(key(' ', body))).toBe(true);
    expect(isPlaybackGesture(key('k', body))).toBe(true);
    expect(isPlaybackGesture(key('K', body))).toBe(true);
    expect(isPlaybackGesture(key('MediaPlayPause', body))).toBe(true);
  });

  test('typing Space/k in the search box or any input is not playback', () => {
    const input = el([], { tagName: 'INPUT' });
    const editable = el([], { tagName: 'DIV', isContentEditable: true });
    expect(isPlaybackGesture(key('k', input))).toBe(false);
    expect(isPlaybackGesture(key(' ', input))).toBe(false);
    expect(isPlaybackGesture(key('k', editable))).toBe(false);
  });

  test('other keys and modified keys are not playback', () => {
    const body = el([], { tagName: 'BODY' });
    expect(isPlaybackGesture(key('a', body))).toBe(false);
    expect(isPlaybackGesture(key('Tab', body))).toBe(false);
    expect(isPlaybackGesture(key('k', body, { metaKey: true }))).toBe(false);
    expect(isPlaybackGesture(key(' ', body, { ctrlKey: true }))).toBe(false);
  });
});

const setupGuard = () => {
  let pauses = 0;
  let released = 0;
  const timers = new Map<number, () => void>();
  let id = 1;
  const guard = createStartPausedGuard({
    pause: () => {
      pauses++;
    },
    isDone: () => false,
    markDone: () => {},
    setTimer: (cb) => {
      timers.set(id, cb);
      return id++;
    },
    clearTimer: (h) => {
      timers.delete(h as number);
    },
    onRelease: () => {
      released++;
    },
  });
  return {
    guard,
    get pauses() {
      return pauses;
    },
    get released() {
      return released;
    },
  };
};

test.describe('start paused guard: videoId safety net and release hook', () => {
  test('dataloaded with a different videoId while enforcing releases the guard', () => {
    const s = setupGuard();
    s.guard.onDataLoaded('AAA');
    expect(s.guard.phase).toBe('enforcing');
    s.guard.onDataLoaded('BBB');
    expect(s.guard.phase).toBe('released');
    s.guard.onPlayAttempt();
    expect(s.pauses).toBe(1);
  });

  test('repeated dataloaded of the same song keeps enforcing', () => {
    const s = setupGuard();
    s.guard.onDataLoaded('AAA');
    s.guard.onDataLoaded('AAA');
    s.guard.onDataLoaded(undefined);
    expect(s.guard.phase).toBe('enforcing');
    s.guard.onPlayAttempt();
    expect(s.pauses).toBe(2);
  });

  test('an unknown first videoId adopts the next known one without releasing', () => {
    const s = setupGuard();
    s.guard.onDataLoaded(undefined);
    s.guard.onDataLoaded('AAA');
    expect(s.guard.phase).toBe('enforcing');
    s.guard.onDataLoaded('BBB');
    expect(s.guard.phase).toBe('released');
  });

  test('a playback command (next/previous/seek/queue) while enforcing releases once', () => {
    const s = setupGuard();
    s.guard.onDataLoaded('AAA');
    s.guard.onUserIntent();
    s.guard.onUserIntent();
    expect(s.guard.phase).toBe('released');
    expect(s.released).toBe(1);
    s.guard.onPlayAttempt();
    expect(s.pauses).toBe(1);
  });
});

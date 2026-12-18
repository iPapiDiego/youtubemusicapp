import { expect, test } from '@playwright/test';

import {
  createDebouncedUrlSaver,
  SONG_URL_SAVE_DEBOUNCE_MS,
} from './song-url-saver';

type TimerHandle = ReturnType<typeof setTimeout>;
type PendingTimer = {
  cb: () => void;
  delayMs: number;
  cancelled: boolean;
};

const createTimers = () => {
  const timers: PendingTimer[] = [];
  return {
    timers,
    setTimer: (cb: () => void, delayMs: number) => {
      const entry: PendingTimer = { cb, delayMs, cancelled: false };
      timers.push(entry);
      return entry as unknown as TimerHandle;
    },
    clearTimer: (handle: TimerHandle) => {
      (handle as unknown as PendingTimer).cancelled = true;
    },
  };
};

test('uses a 30 second debounce by default', () => {
  expect(SONG_URL_SAVE_DEBOUNCE_MS).toBe(30_000);

  const written: string[] = [];
  const { timers, setTimer, clearTimer } = createTimers();
  const saver = createDebouncedUrlSaver({
    write: (url) => written.push(url),
    setTimer,
    clearTimer,
  });

  saver.schedule('https://music.youtube.com/watch?v=first');

  expect(written).toEqual([]);
  expect(timers).toHaveLength(1);
  expect(timers[0].delayMs).toBe(30_000);
});

test('writes only the last URL after the debounce and cancels older timers', () => {
  const written: string[] = [];
  const { timers, setTimer, clearTimer } = createTimers();
  const saver = createDebouncedUrlSaver({
    write: (url) => written.push(url),
    debounceMs: 1000,
    setTimer,
    clearTimer,
  });

  saver.schedule('https://music.youtube.com/watch?v=one');
  saver.schedule('https://music.youtube.com/watch?v=two');
  saver.schedule('https://music.youtube.com/watch?v=three');

  expect(written).toEqual([]);
  expect(timers).toHaveLength(3);
  expect(timers.map((timer) => timer.cancelled)).toEqual([true, true, false]);

  timers[2].cb();

  expect(written).toEqual(['https://music.youtube.com/watch?v=three']);
});

test('flush writes the pending URL immediately and cancels the timer', () => {
  const written: string[] = [];
  const { timers, setTimer, clearTimer } = createTimers();
  const saver = createDebouncedUrlSaver({
    write: (url) => written.push(url),
    debounceMs: 30_000,
    setTimer,
    clearTimer,
  });

  saver.schedule('https://music.youtube.com/watch?v=closing');
  expect(saver.getPendingUrl()).toBe(
    'https://music.youtube.com/watch?v=closing',
  );

  saver.flush();
  expect(timers[0].cancelled).toBe(true);
  expect(written).toEqual(['https://music.youtube.com/watch?v=closing']);
  expect(saver.getPendingUrl()).toBeUndefined();

  // A late timer callback or a second flush must not write again.
  timers[0].cb();
  saver.flush();
  expect(written).toEqual(['https://music.youtube.com/watch?v=closing']);
});

test('flush without pending URL does nothing and empty URLs are ignored', () => {
  const written: string[] = [];
  const { timers, setTimer, clearTimer } = createTimers();
  const saver = createDebouncedUrlSaver({
    write: (url) => written.push(url),
    setTimer,
    clearTimer,
  });

  saver.flush();
  saver.schedule(undefined);
  saver.schedule('');
  saver.flush();

  expect(written).toEqual([]);
  expect(timers).toHaveLength(0);
});

test('repeating the same pending URL keeps the original deadline', () => {
  const written: string[] = [];
  const { timers, setTimer, clearTimer } = createTimers();
  const saver = createDebouncedUrlSaver({
    write: (url) => written.push(url),
    debounceMs: 5000,
    setTimer,
    clearTimer,
  });

  const url = 'https://music.youtube.com/watch?v=same';
  saver.schedule(url);
  saver.schedule(url);

  expect(timers).toHaveLength(1);
  expect(timers[0].cancelled).toBe(false);
  timers[0].cb();
  expect(written).toEqual([url]);
});

test('does not rewrite a URL that was already flushed', () => {
  const written: string[] = [];
  const { setTimer, clearTimer } = createTimers();
  const saver = createDebouncedUrlSaver({
    write: (url) => written.push(url),
    setTimer,
    clearTimer,
  });

  const url = 'https://music.youtube.com/watch?v=repeat';
  saver.schedule(url);
  saver.flush();
  saver.schedule(url);
  saver.flush();

  expect(written).toEqual([url]);
});

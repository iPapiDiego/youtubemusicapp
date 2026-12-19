import { expect, test } from '@playwright/test';

import {
  installPageCache,
  type PageCacheRecord,
  type PageCacheStorage,
  type PageCacheWindowLike,
} from './runtime';

// Navigation-aware prefetch: separate file so the existing suite stays untouched.

const createStorage = (): PageCacheStorage => {
  const map = new Map<string, PageCacheRecord>();
  return {
    get: (key) => Promise.resolve(map.get(key)),
    put: (record) => {
      map.set(record.key, { ...record });
      return Promise.resolve();
    },
    touch: (key, lastUsedAt) => {
      const record = map.get(key);
      if (record) record.lastUsedAt = lastUsedAt;
      return Promise.resolve();
    },
    delete: (key) => {
      map.delete(key);
      return Promise.resolve();
    },
    entries: () =>
      Promise.resolve(
        Array.from(map.values()).map(
          ({ key, size, createdAt, lastUsedAt }) => ({
            key,
            size,
            createdAt,
            lastUsedAt,
          }),
        ),
      ),
    clear: () => {
      map.clear();
      return Promise.resolve();
    },
  };
};

const createHarness = () => {
  let clock = Date.UTC(2026, 11, 19);
  const listeners = new Map<string, Set<() => void>>();
  const timers: Array<() => void> = [];
  const requested: string[] = [];
  let onFetch: () => void = () => undefined;
  const windowLike: PageCacheWindowLike = {
    location: { href: 'https://music.youtube.com/' },
    document: { documentElement: { hasAttribute: () => false } },
    fetch: (_input, init) => {
      const rawBody = init?.body;
      if (typeof rawBody === 'string') {
        requested.push(
          String((JSON.parse(rawBody) as Record<string, unknown>).browseId),
        );
      }
      onFetch();
      return Promise.resolve(new Response('{"ok":true}', { status: 200 }));
    },
    ytcfg: { get: (key) => (key === 'DATASYNC_ID' ? 'account-1' : undefined) },
    addEventListener: (type, listener) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(listener);
    },
    removeEventListener: (type, listener) => {
      listeners.get(type)?.delete(listener);
    },
  };
  const handle = installPageCache(
    {
      window: windowLike,
      document: windowLike.document,
      storage: createStorage(),
      fetch: windowLike.fetch,
      now: () => clock,
      setTimeout(this: unknown, handler: () => void) {
        if (this === undefined) throw new Error('setTimeout lost its this');
        timers.push(handler);
        return timers.length;
      },
    },
    { prefetch: true },
  );
  return {
    handle,
    requested,
    timers,
    listenerCount: (type: string) => listeners.get(type)?.size ?? 0,
    emit: (type: string) => listeners.get(type)?.forEach((fn) => fn()),
    advance: (ms: number) => {
      clock += ms;
    },
    setOnFetch: (fn: () => void) => {
      onFetch = fn;
    },
    seedTemplate: async () => {
      await windowLike.fetch!('/youtubei/v1/browse?alt=json', {
        method: 'POST',
        body: JSON.stringify({ browseId: 'FEmusic_home', context: {} }),
      });
      await handle.waitForPending();
      requested.length = 0;
    },
  };
};

test('prefetch runs immediately when no navigation event was seen', async () => {
  const h = createHarness();
  await h.seedTemplate();
  await h.handle.runPrefetch();
  await h.handle.waitForPending();
  expect(h.requested).toEqual([
    'FEmusic_home',
    'FEmusic_explore',
    'FEmusic_library_landing',
  ]);
  expect(h.timers).toHaveLength(0);
});

test('a recent navigation defers the prefetch without using the throttle', async () => {
  const h = createHarness();
  await h.seedTemplate();
  h.emit('yt-navigate-start');
  await h.handle.runPrefetch();
  await h.handle.waitForPending();
  expect(h.requested).toHaveLength(0);
  expect(h.timers).toHaveLength(1);

  // A second call while deferred does not stack another timer.
  await h.handle.runPrefetch();
  expect(h.timers).toHaveLength(1);

  h.advance(2500);
  h.timers.shift()!();
  await h.handle.waitForPending();
  expect(h.requested).toEqual([
    'FEmusic_home',
    'FEmusic_explore',
    'FEmusic_library_landing',
  ]);
});

test('a navigation in the middle stops the prefetch and repeats it later', async () => {
  const h = createHarness();
  await h.seedTemplate();
  h.setOnFetch(() => {
    if (h.requested.length === 1) h.emit('yt-navigate-finish');
  });
  await h.handle.runPrefetch();
  await h.handle.waitForPending();
  expect(h.requested).toEqual(['FEmusic_home']);
  expect(h.timers).toHaveLength(1);

  h.setOnFetch(() => undefined);
  h.requested.length = 0;
  h.advance(2500);
  h.timers.shift()!();
  await h.handle.waitForPending();
  expect(h.requested).toEqual([
    'FEmusic_home',
    'FEmusic_explore',
    'FEmusic_library_landing',
  ]);
});

test('dispose removes the navigation listeners and cancels a deferred prefetch', async () => {
  const h = createHarness();
  await h.seedTemplate();
  expect(h.listenerCount('yt-navigate-start')).toBe(1);
  expect(h.listenerCount('yt-navigate-finish')).toBe(1);
  h.emit('yt-navigate-start');
  await h.handle.runPrefetch();
  expect(h.timers).toHaveLength(1);

  h.handle.dispose();
  expect(h.listenerCount('yt-navigate-start')).toBe(0);
  expect(h.listenerCount('yt-navigate-finish')).toBe(0);

  h.advance(2500);
  h.timers.shift()!();
  await h.handle.waitForPending();
  expect(h.requested).toHaveLength(0);
});

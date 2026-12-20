import { expect, test } from '@playwright/test';

import {
  installPageCache,
  type PageCacheMeta,
  type PageCacheRecord,
  type PageCacheStorage,
  type PageCacheWindowLike,
} from './runtime';

// Smart expiry (30 days without use), gradual purge and batched LRU:
// separate file so the existing suites stay untouched.

const DAY = 24 * 60 * 60 * 1000;

class MemoryStorage implements PageCacheStorage {
  records = new Map<string, PageCacheRecord>();
  deleteCalls: string[] = [];

  get(key: string): Promise<PageCacheRecord | undefined> {
    return Promise.resolve(this.records.get(key));
  }

  put(record: PageCacheRecord): Promise<void> {
    this.records.set(record.key, { ...record });
    return Promise.resolve();
  }

  touch(key: string, lastUsedAt: number): Promise<void> {
    const record = this.records.get(key);
    if (record) record.lastUsedAt = lastUsedAt;
    return Promise.resolve();
  }

  delete(key: string): Promise<void> {
    this.deleteCalls.push(key);
    this.records.delete(key);
    return Promise.resolve();
  }

  entries(): Promise<PageCacheMeta[]> {
    return Promise.resolve(
      Array.from(this.records.values()).map(
        ({ key, size, createdAt, lastUsedAt }) => ({
          key,
          size,
          createdAt,
          lastUsedAt,
        }),
      ),
    );
  }

  clear(): Promise<void> {
    this.records.clear();
    return Promise.resolve();
  }
}

interface HarnessOptions {
  storage?: MemoryStorage;
  startAt?: number;
  fetchImpl?: (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => Promise<Response>;
}

const createHarness = (options: HarnessOptions = {}) => {
  const storage = options.storage ?? new MemoryStorage();
  let clock = options.startAt ?? Date.UTC(2026, 11, 19);
  const listeners = new Map<string, Set<() => void>>();
  const idleQueue: Array<() => void> = [];
  const timers: Array<() => void> = [];
  const fetchImpl =
    options.fetchImpl ??
    (() => Promise.resolve(new Response('{"ok":true}', { status: 200 })));
  const windowLike: PageCacheWindowLike = {
    location: { href: 'https://music.youtube.com/' },
    document: { documentElement: { hasAttribute: () => false } },
    fetch: fetchImpl,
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
      storage,
      fetch: windowLike.fetch,
      now: () => clock,
      requestIdleCallback: (callback) => {
        idleQueue.push(callback);
        return idleQueue.length;
      },
      setTimeout: (handler) => {
        timers.push(handler);
        return timers.length;
      },
    },
    { prefetch: false },
  );
  return {
    handle,
    storage,
    windowLike,
    idleQueue,
    timers,
    now: () => clock,
    advance: (ms: number) => {
      clock += ms;
    },
    emit: (type: string) => listeners.get(type)?.forEach((fn) => fn()),
    flushIdle: async () => {
      const callback = idleQueue.shift();
      if (!callback) throw new Error('no idle callback queued');
      callback();
      await handle.waitForPending();
    },
  };
};

test('entries expire after 30 days without use, not since creation', () => {
  const harness = createHarness();
  const now = 50 * DAY;
  expect(harness.handle.maxEntryAgeMs).toBe(30 * DAY);
  expect(
    harness.handle.isExpired(
      { createdAt: now - (60 * DAY), lastUsedAt: now - (30 * DAY) },
      now,
    ),
  ).toBe(false);
  expect(
    harness.handle.isExpired(
      { createdAt: now - (31 * DAY), lastUsedAt: now - (30 * DAY) - 1 },
      now,
    ),
  ).toBe(true);
  expect(
    harness.handle.isExpired(
      { createdAt: now - (90 * DAY), lastUsedAt: now - DAY },
      now,
    ),
  ).toBe(false);
  expect(harness.handle.isExpired({ createdAt: now - (30 * DAY) }, now)).toBe(
    false,
  );
  expect(harness.handle.isExpired({ createdAt: now - (30 * DAY) - 1 }, now)).toBe(
    true,
  );
});

test('a recently used entry survives even when created long ago', async () => {
  let calls = 0;
  const harness = createHarness({
    fetchImpl: () => {
      calls += 1;
      return Promise.resolve(
        new Response(JSON.stringify({ network: calls }), { status: 200 }),
      );
    },
  });
  const body = { browseId: 'FEmusic_home' };
  const key = harness.handle.buildCacheKey(body, 'account-1')!;
  const now = harness.now();
  await harness.storage.put({
    key,
    body: JSON.stringify({ cached: true }),
    size: 16,
    createdAt: now - (90 * DAY),
    lastUsedAt: now - DAY,
  });

  const response = await harness.windowLike.fetch!('/youtubei/v1/browse', {
    method: 'POST',
    body: JSON.stringify(body),
  });
  expect(await response.json()).toEqual({ cached: true });
  await harness.handle.waitForPending();
  expect(calls).toBe(1);
  expect((await harness.storage.get(key))?.lastUsedAt).toBe(now);
});

test('an expired entry awaiting purge is not served as fresh', async () => {
  let calls = 0;
  const harness = createHarness({
    fetchImpl: () => {
      calls += 1;
      return Promise.resolve(
        new Response(JSON.stringify({ revision: calls }), { status: 200 }),
      );
    },
  });
  const body = { browseId: 'FEmusic_home' };
  const key = harness.handle.buildCacheKey(body, 'account-1')!;
  const now = harness.now();
  await harness.storage.put({
    key,
    body: JSON.stringify({ cached: true }),
    size: 16,
    createdAt: now - (40 * DAY),
    lastUsedAt: now - (30 * DAY) - 1,
  });

  const response = await harness.windowLike.fetch!('/youtubei/v1/browse', {
    method: 'POST',
    body: JSON.stringify(body),
  });
  expect(await response.json()).toEqual({ revision: 1 });
  await harness.handle.waitForPending();
  expect(calls).toBe(1);
  expect((await harness.storage.get(key))?.body).toBe(
    JSON.stringify({ revision: 1 }),
  );
});

test('gradual purge deletes expired entries in batches and never all at once', async () => {
  const storage = new MemoryStorage();
  const now = Date.UTC(2026, 11, 19);
  for (let index = 0; index < 55; index += 1) {
    await storage.put({
      key: `expired-${String(index).padStart(2, '0')}`,
      body: '{}',
      size: 2,
      createdAt: now - (60 * DAY),
      lastUsedAt: now - (31 * DAY),
    });
  }
  const harness = createHarness({ storage, startAt: now });
  expect(harness.idleQueue).toHaveLength(1);

  await harness.flushIdle();
  expect(storage.deleteCalls).toHaveLength(20);
  expect(storage.records.size).toBe(35);
  expect(harness.idleQueue).toHaveLength(1);

  await harness.flushIdle();
  expect(storage.deleteCalls).toHaveLength(40);
  expect(storage.records.size).toBe(15);
  expect(harness.idleQueue).toHaveLength(1);

  await harness.flushIdle();
  expect(storage.deleteCalls).toHaveLength(55);
  expect(storage.records.size).toBe(0);
  expect(harness.idleQueue).toHaveLength(0);
});

test('purge does not delete during SPA navigation and resumes when quiet', async () => {
  const storage = new MemoryStorage();
  const now = Date.UTC(2026, 11, 19);
  for (let index = 0; index < 30; index += 1) {
    await storage.put({
      key: `expired-${String(index).padStart(2, '0')}`,
      body: '{}',
      size: 2,
      createdAt: now - (60 * DAY),
      lastUsedAt: now - (31 * DAY),
    });
  }
  const harness = createHarness({ storage, startAt: now });
  harness.emit('yt-navigate-start');

  await harness.flushIdle();
  expect(storage.deleteCalls).toHaveLength(0);
  expect(storage.records.size).toBe(30);
  expect(harness.timers).toHaveLength(1);

  harness.advance(2500);
  const retry = harness.timers.shift()!;
  retry();
  await harness.handle.waitForPending();
  expect(storage.deleteCalls).toHaveLength(20);
  expect(storage.records.size).toBe(10);
  expect(harness.idleQueue).toHaveLength(1);

  await harness.flushIdle();
  expect(storage.deleteCalls).toHaveLength(30);
  expect(storage.records.size).toBe(0);
});

test('LRU eviction runs in idle batches starting from the least recently used', async () => {
  const storage = new MemoryStorage();
  const now = Date.UTC(2026, 11, 19);
  const entrySize = 100 * 1024 * 1024;
  for (let index = 0; index < 32; index += 1) {
    await storage.put({
      key: `lru-${String(index).padStart(2, '0')}`,
      body: '{}',
      size: entrySize,
      createdAt: now - (32 * DAY),
      lastUsedAt: now - ((32 - index) * 1000),
    });
  }
  const harness = createHarness({ storage, startAt: now });
  await harness.flushIdle();
  expect(storage.deleteCalls).toHaveLength(0);

  const body = { browseId: 'FEmusic_home' };
  const response = await harness.windowLike.fetch!('/youtubei/v1/browse', {
    method: 'POST',
    body: JSON.stringify(body),
  });
  expect(await response.json()).toEqual({ ok: true });
  await harness.handle.waitForPending();
  expect(harness.idleQueue).toHaveLength(1);

  await harness.flushIdle();
  expect(storage.deleteCalls).toHaveLength(20);
  expect(storage.deleteCalls.slice(0, 2)).toEqual(['lru-00', 'lru-01']);
  expect(storage.records.size).toBe(13);
  expect(harness.idleQueue).toHaveLength(1);

  await harness.flushIdle();
  expect(storage.deleteCalls).toHaveLength(22);
  expect(storage.deleteCalls.slice(20)).toEqual(['lru-20', 'lru-21']);
  expect(storage.records.size).toBe(11);
  expect(harness.idleQueue).toHaveLength(0);
  const total = Array.from(storage.records.values()).reduce(
    (sum, record) => sum + record.size,
    0,
  );
  expect(total).toBeLessThanOrEqual(harness.handle.maxCacheBytes);
});

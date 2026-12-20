import { deflateSync, gzipSync } from 'node:zlib';

import { expect, test } from '@playwright/test';

import {
  installPageCache,
  type PageCacheMeta,
  type PageCacheRecord,
  type PageCacheStorage,
  type PageCacheWindowLike,
} from './runtime';

class MemoryStorage implements PageCacheStorage {
  records = new Map<string, PageCacheRecord>();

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

const inputUrl = (input: RequestInfo | URL): string => {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
};

interface HarnessOptions {
  accountId?: string | null;
  prefetch?: boolean;
  startAt?: number;
  storage?: MemoryStorage;
  requestIdleCallback?: (
    callback: () => void,
    options?: { timeout?: number },
  ) => number;
  fetchImpl?: (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => Promise<Response>;
}

const createHarness = (options: HarnessOptions = {}) => {
  const storage = options.storage ?? new MemoryStorage();
  let detached = false;
  let clock = options.startAt ?? Date.UTC(2026, 11, 19);
  const fetchCalls: Array<{ url: string; init?: RequestInit }> = [];
  const fetchImpl =
    options.fetchImpl ??
    (() => Promise.resolve(new Response('{"ok":true}', { status: 200 })));
  const windowLike: PageCacheWindowLike = {
    location: { href: 'https://music.youtube.com/' },
    document: {
      documentElement: {
        hasAttribute: (name) =>
          name === 'data-video-surface-detached' && detached,
      },
    },
    fetch: (input, init) => {
      fetchCalls.push({ url: inputUrl(input), init });
      return fetchImpl(input, init);
    },
    ytcfg:
      options.accountId === null
        ? undefined
        : {
            get: (key) =>
              key === 'DATASYNC_ID' ? (options.accountId ?? 'account-1') : undefined,
          },
  };
  const handle = installPageCache(
    {
      window: windowLike,
      document: windowLike.document,
      storage,
      fetch: windowLike.fetch,
      now: () => clock,
      requestIdleCallback: options.requestIdleCallback,
      setTimeout: () => 0,
    },
    { prefetch: options.prefetch ?? false },
  );
  return {
    handle,
    storage,
    windowLike,
    fetchCalls,
    now: () => clock,
    setDetached: (value: boolean) => {
      detached = value;
    },
    advanceTime: (ms: number) => {
      clock += ms;
    },
  };
};

test('only browses without continuation are eligible', () => {
  const { handle } = createHarness();
  const post = (url: string, body: Record<string, unknown>) =>
    handle.isEligibleBrowse(url, 'POST', JSON.stringify(body));

  expect(post('/youtubei/v1/browse', { browseId: 'FEmusic_home' })).toBe(true);
  expect(
    post('https://music.youtube.com/youtubei/v1/browse?alt=json&prettyPrint=false', {
      browseId: 'VLplaylist',
      params: 'abc',
    }),
  ).toBe(true);
  expect(
    post('/youtubei/v1/browse?continuation=abc', { browseId: 'FEmusic_home' }),
  ).toBe(false);
  expect(
    post('/youtubei/v1/browse', {
      browseId: 'FEmusic_home',
      continuation: 'abc',
    }),
  ).toBe(false);
  for (const endpoint of [
    '/youtubei/v1/search',
    '/youtubei/v1/next',
    '/youtubei/v1/player',
    '/youtubei/v1/music/get_queue',
    '/youtubei/v1/get_queue',
    '/youtubei/v1/like/like',
    '/youtubei/v1/playlist/edit',
    '/youtubei/v1/music/get_home',
  ]) {
    expect(post(endpoint, { browseId: 'FEmusic_home' })).toBe(false);
  }
  expect(
    handle.isEligibleBrowse(
      '/youtubei/v1/browse',
      'GET',
      JSON.stringify({ browseId: 'FEmusic_home' }),
    ),
  ).toBe(false);
});

test('cache key includes account, browseId, params, hl and gl; no account means no key', () => {
  const { handle } = createHarness();
  const body = {
    browseId: 'FEmusic_home',
    params: 'p1',
    context: { client: { hl: 'es', gl: 'MX' } },
  };

  expect(handle.buildCacheKey(body, null)).toBeNull();
  expect(handle.buildCacheKey(body, '')).toBeNull();
  expect(handle.buildCacheKey(body, undefined)).toBeNull();
  const key = handle.buildCacheKey(body, 'acct');
  expect(key).toEqual(expect.any(String));
  expect(handle.buildCacheKey({ ...body, browseId: 'FEmusic_explore' }, 'acct')).not.toBe(key);
  expect(handle.buildCacheKey({ ...body, params: 'p2' }, 'acct')).not.toBe(key);
  expect(
    handle.buildCacheKey(
      { ...body, context: { client: { hl: 'en', gl: 'MX' } } },
      'acct',
    ),
  ).not.toBe(key);
  expect(
    handle.buildCacheKey(
      { ...body, context: { client: { hl: 'es', gl: 'US' } } },
      'acct',
    ),
  ).not.toBe(key);
  expect(handle.buildCacheKey(body, 'other')).not.toBe(key);
});

test('entries expire after 7 days', () => {
  const { handle } = createHarness();
  const day = 24 * 60 * 60 * 1000;
  const now = 10 * day;
  expect(handle.maxEntryAgeMs).toBe(30 * day);
  expect(handle.isExpired({ createdAt: now - (30 * day) }, now)).toBe(false);
  expect(handle.isExpired({ createdAt: now - (30 * day) - 1 }, now)).toBe(true);
});

test('LRU eviction keeps the total under 1 GB', () => {
  const { handle } = createHarness();
  const max = handle.maxCacheBytes;
  expect(max).toBe(1024 * 1024 * 1024);
  const entries: PageCacheMeta[] = [
    { key: 'a', size: 700 * 1024 * 1024, createdAt: 1, lastUsedAt: 1 },
    { key: 'b', size: 400 * 1024 * 1024, createdAt: 1, lastUsedAt: 3 },
    { key: 'c', size: 400 * 1024 * 1024, createdAt: 1, lastUsedAt: 2 },
  ];
  expect(handle.selectLruEvictions(entries, max)).toEqual(['a']);
  expect(
    handle.selectLruEvictions(
      [
        { key: 'a', size: 800 * 1024 * 1024, createdAt: 1, lastUsedAt: 5 },
        { key: 'b', size: 700 * 1024 * 1024, createdAt: 1, lastUsedAt: 1 },
        { key: 'c', size: 500 * 1024 * 1024, createdAt: 1, lastUsedAt: 3 },
      ],
      max,
    ),
  ).toEqual(['b', 'c']);
  expect(
    handle.selectLruEvictions(
      [{ key: 'a', size: 500 * 1024 * 1024, createdAt: 1, lastUsedAt: 1 }],
      max,
    ),
  ).toEqual([]);
});

test('cache writes enforce the 1 GB LRU cap', async () => {
  let idleCallback: (() => void) | null = null;
  const harness = createHarness({
    requestIdleCallback: (callback) => {
      idleCallback = callback;
      return 1;
    },
    fetchImpl: () =>
      Promise.resolve(
        new Response(JSON.stringify({ fresh: true }), { status: 200 }),
      ),
  });
  const body = {
    browseId: 'FEmusic_home',
    context: { client: { hl: 'es', gl: 'MX' } },
  };
  const key = harness.handle.buildCacheKey(body, 'account-1');
  expect(key).toEqual(expect.any(String));
  await harness.storage.put({
    key: 'oldest',
    body: '{}',
    size: 700 * 1024 * 1024,
    createdAt: harness.now(),
    lastUsedAt: 1,
  });
  await harness.storage.put({
    key: 'middle',
    body: '{}',
    size: 500 * 1024 * 1024,
    createdAt: harness.now(),
    lastUsedAt: 2,
  });

  const response = await harness.windowLike.fetch!('/youtubei/v1/browse', {
    method: 'POST',
    body: JSON.stringify(body),
  });
  expect(response.status).toBe(200);
  await harness.handle.waitForPending();
  expect(idleCallback).not.toBeNull();
  idleCallback!();
  await harness.handle.waitForPending();

  const entries = await harness.storage.entries();
  const keys = entries.map((entry) => entry.key);
  expect(keys).toContain(key);
  expect(keys).not.toContain('oldest');
  expect(keys).toContain('middle');
  const total = entries.reduce((sum, entry) => sum + entry.size, 0);
  expect(total).toBeLessThanOrEqual(1024 * 1024 * 1024);
});

test('startup purge removes entries older than 30 days', async () => {
  const storage = new MemoryStorage();
  const probe = createHarness({ storage });
  const day = 24 * 60 * 60 * 1000;
  const key = probe.handle.buildCacheKey(
    { browseId: 'FEmusic_home' },
    'account-1',
  );
  expect(key).toEqual(expect.any(String));
  const recentKey = probe.handle.buildCacheKey(
    { browseId: 'FEmusic_explore' },
    'account-1',
  );
  expect(recentKey).toEqual(expect.any(String));
  const now = probe.now();
  await storage.put({
    key: key!,
    body: '{"stale":true}',
    size: 14,
    createdAt: now - (60 * day),
    lastUsedAt: now - (31 * day),
  });
  await storage.put({
    key: recentKey!,
    body: '{"recent":true}',
    size: 15,
    createdAt: now - (60 * day),
    lastUsedAt: now - day,
  });

  let idleCallback: (() => void) | null = null;
  const harness = createHarness({
    storage,
    startAt: now,
    requestIdleCallback: (callback) => {
      idleCallback = callback;
      return 1;
    },
  });
  expect(idleCallback).not.toBeNull();
  idleCallback!();
  await harness.handle.waitForPending();
  expect(await storage.get(key!)).toBeUndefined();
  expect(await storage.get(recentKey!)).toBeDefined();
});

test('SWR serves cached JSON and revalidates in the background', async () => {
  const bodies = [
    JSON.stringify({ revision: 1 }),
    JSON.stringify({ revision: 2 }),
    JSON.stringify({ revision: 3 }),
  ];
  let call = 0;
  const harness = createHarness({
    fetchImpl: () => {
      const body = bodies[Math.min(call, bodies.length - 1)];
      call += 1;
      return Promise.resolve(
        new Response(body, {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    },
  });
  const requestBody = JSON.stringify({
    browseId: 'FEmusic_home',
    context: { client: { hl: 'es', gl: 'MX' } },
  });
  const init: RequestInit = {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'authorization': 'test-auth-value',
    },
    body: requestBody,
  };

  const first = await harness.windowLike.fetch!(
    '/youtubei/v1/browse?alt=json',
    init,
  );
  expect(await first.json()).toEqual({ revision: 1 });
  await harness.handle.waitForPending();
  expect(call).toBe(1);
  const stored = Array.from(harness.storage.records.values());
  expect(stored).toHaveLength(1);
  expect(Object.keys(stored[0]).sort()).toEqual([
    'body',
    'createdAt',
    'key',
    'lastUsedAt',
    'size',
  ]);
  expect(stored[0].body).toBe(bodies[0]);

  const second = await harness.windowLike.fetch!(
    '/youtubei/v1/browse?alt=json',
    init,
  );
  expect(await second.json()).toEqual({ revision: 1 });
  expect(call).toBe(2);
  await harness.handle.waitForPending();
  const updated = Array.from(harness.storage.records.values());
  expect(updated[0].body).toBe(bodies[1]);

  const third = await harness.windowLike.fetch!(
    '/youtubei/v1/browse?alt=json',
    init,
  );
  expect(await third.json()).toEqual({ revision: 2 });
  await harness.handle.waitForPending();
  expect(call).toBe(3);
});

test('expired entries are not served and get replaced by the network response', async () => {
  let revision = 0;
  const harness = createHarness({
    fetchImpl: () => {
      revision += 1;
      return Promise.resolve(
        new Response(JSON.stringify({ revision }), { status: 200 }),
      );
    },
  });
  const body = JSON.stringify({ browseId: 'FEmusic_home' });
  const init: RequestInit = { method: 'POST', body };
  const first = await harness.windowLike.fetch!('/youtubei/v1/browse', init);
  expect(await first.json()).toEqual({ revision: 1 });
  await harness.handle.waitForPending();

  harness.advanceTime(31 * 24 * 60 * 60 * 1000);
  const second = await harness.windowLike.fetch!('/youtubei/v1/browse', init);
  expect(await second.json()).toEqual({ revision: 2 });
  await harness.handle.waitForPending();
  expect(revision).toBe(2);
});

test('without an account id nothing is cached', async () => {
  let calls = 0;
  const harness = createHarness({
    accountId: null,
    fetchImpl: () => {
      calls += 1;
      return Promise.resolve(new Response('{"ok":true}', { status: 200 }));
    },
  });
  const response = await harness.windowLike.fetch!('/youtubei/v1/browse', {
    method: 'POST',
    body: JSON.stringify({ browseId: 'FEmusic_home' }),
  });
  expect(await response.json()).toEqual({ ok: true });
  await harness.handle.waitForPending();
  expect(calls).toBe(1);
  expect(harness.storage.records.size).toBe(0);
});

test('prefetch reuses the last real browse template and is throttled', async () => {
  const requested: Array<{ url: string; init?: RequestInit }> = [];
  const harness = createHarness({
    prefetch: true,
    requestIdleCallback: () => 1,
    fetchImpl: (input, init) => {
      requested.push({ url: inputUrl(input), init });
      return Promise.resolve(
        new Response('{"prefetched":true}', { status: 200 }),
      );
    },
  });
  const body = {
    browseId: 'FEmusic_home',
    params: 'tab',
    context: { client: { hl: 'es', gl: 'MX' } },
  };
  await harness.windowLike.fetch!('/youtubei/v1/browse?alt=json', {
    method: 'POST',
    headers: { authorization: 'Bearer test' },
    body: JSON.stringify(body),
  });
  await harness.handle.waitForPending();
  requested.length = 0;

  await harness.handle.runPrefetch();
  await harness.handle.waitForPending();
  expect(requested).toHaveLength(3);
  const prefetchBodies = requested.map((entry) => {
    const rawBody = entry.init?.body;
    if (typeof rawBody !== 'string') return {};
    return JSON.parse(rawBody) as Record<string, unknown>;
  });
  expect(prefetchBodies.map((prefetchBody) => prefetchBody.browseId)).toEqual([
    'FEmusic_home',
    'FEmusic_explore',
    'FEmusic_library_landing',
  ]);
  for (const prefetchBody of prefetchBodies) {
    expect(prefetchBody.params).toBeUndefined();
  }
  for (const entry of requested) {
    expect(entry.url).toBe('https://music.youtube.com/youtubei/v1/browse?alt=json');
    expect(entry.init?.headers).toEqual([['authorization', 'Bearer test']]);
  }
  const keys = (await harness.storage.entries()).map((entry) => entry.key);
  for (const browseId of [
    'FEmusic_home',
    'FEmusic_explore',
    'FEmusic_library_landing',
  ]) {
    expect(keys).toContain(
      harness.handle.buildCacheKey(
        { ...body, browseId, params: undefined },
        'account-1',
      ),
    );
  }

  requested.length = 0;
  await harness.handle.runPrefetch();
  expect(requested).toHaveLength(0);
});

test('prefetch skips while the window is hidden', async () => {
  let calls = 0;
  const harness = createHarness({
    prefetch: true,
    requestIdleCallback: () => 1,
    fetchImpl: () => {
      calls += 1;
      return Promise.resolve(new Response('{"ok":true}', { status: 200 }));
    },
  });
  await harness.windowLike.fetch!('/youtubei/v1/browse', {
    method: 'POST',
    body: JSON.stringify({ browseId: 'FEmusic_home' }),
  });
  await harness.handle.waitForPending();
  calls = 0;
  harness.setDetached(true);

  await harness.handle.runPrefetch();
  await harness.handle.waitForPending();
  expect(calls).toBe(0);
});

const compressedBrowseBody = (params: string) => ({
  browseId: 'FEmusic_home',
  params,
  context: { client: { hl: 'es', gl: 'MX' } },
});

const toArrayBufferBytes = (buffer: Uint8Array): Uint8Array<ArrayBuffer> => {
  const bytes = new Uint8Array(buffer.byteLength);
  bytes.set(buffer);
  return bytes;
};

const gzipBytes = (raw: string): Uint8Array<ArrayBuffer> =>
  toArrayBufferBytes(gzipSync(raw));

const deflateBytes = (raw: string): Uint8Array<ArrayBuffer> =>
  toArrayBufferBytes(deflateSync(raw));

type CompressedPayload = Uint8Array<ArrayBuffer> | ArrayBuffer | Blob;

interface CompressedCase {
  label: string;
  body: Record<string, unknown>;
  headers: HeadersInit | undefined;
  compress: (raw: string) => Uint8Array<ArrayBuffer>;
  makeBody: (bytes: Uint8Array<ArrayBuffer>) => CompressedPayload;
  asRequest: boolean;
}

test('gzip and deflate compressed bodies get a valid key and serve cache hits', async () => {
  let call = 0;
  const harness = createHarness({
    fetchImpl: () => {
      call += 1;
      return Promise.resolve(
        new Response(JSON.stringify({ revision: call }), { status: 200 }),
      );
    },
  });
  const cases: CompressedCase[] = [
    {
      label: 'gzip ArrayBuffer',
      body: compressedBrowseBody('gzip-array-buffer'),
      headers: { 'content-encoding': 'gzip' },
      compress: gzipBytes,
      makeBody: (bytes) => bytes.buffer,
      asRequest: false,
    },
    {
      label: 'gzip Blob',
      body: compressedBrowseBody('gzip-blob'),
      headers: new Headers({ 'Content-Encoding': 'gzip' }),
      compress: gzipBytes,
      makeBody: (bytes) => new Blob([bytes]),
      asRequest: false,
    },
    {
      label: 'deflate TypedArray',
      body: compressedBrowseBody('deflate-typed-array'),
      headers: new Headers({ 'content-encoding': 'deflate' }),
      compress: deflateBytes,
      makeBody: (bytes) => bytes,
      asRequest: false,
    },
    {
      label: 'gzip Request with magic bytes and no header',
      body: compressedBrowseBody('gzip-request-magic'),
      headers: undefined,
      compress: gzipBytes,
      makeBody: (bytes) => bytes,
      asRequest: true,
    },
  ];

  for (const testCase of cases) {
    const raw = JSON.stringify(testCase.body);
    const compressed = testCase.compress(raw);
    const payload = testCase.makeBody(compressed);
    const init: RequestInit = {
      method: 'POST',
      ...(testCase.headers ? { headers: testCase.headers } : {}),
      body: payload,
    };
    const url = 'https://music.youtube.com/youtubei/v1/browse?alt=json';
    const requestInput = testCase.asRequest ? new Request(url, init) : url;
    const requestInit = testCase.asRequest ? undefined : init;
    const before = call;
    const first = await harness.windowLike.fetch!(requestInput, requestInit);
    expect(await first.json(), testCase.label).toEqual({
      revision: before + 1,
    });
    await harness.handle.waitForPending();

    const key = harness.handle.buildCacheKey(testCase.body, 'account-1');
    expect(key, testCase.label).toEqual(expect.any(String));
    expect(await harness.storage.get(key!), testCase.label).toBeDefined();

    const second = await harness.windowLike.fetch!(requestInput, requestInit);
    expect(await second.json(), testCase.label).toEqual({
      revision: before + 1,
    });
    await harness.handle.waitForPending();
  }
});

test('an uncompressed Request body is still eligible and cached', async () => {
  let call = 0;
  const harness = createHarness({
    fetchImpl: () => {
      call += 1;
      return Promise.resolve(
        new Response(JSON.stringify({ revision: call }), { status: 200 }),
      );
    },
  });
  const url = 'https://music.youtube.com/youtubei/v1/browse?alt=json';
  const body = compressedBrowseBody('plain-request');
  const makeRequest = () =>
    new Request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  const first = await harness.windowLike.fetch!(makeRequest());
  expect(await first.json()).toEqual({ revision: 1 });
  await harness.handle.waitForPending();
  const key = harness.handle.buildCacheKey(body, 'account-1');
  expect(key).toEqual(expect.any(String));
  expect((await harness.storage.get(key!))?.body).toBe(
    JSON.stringify({ revision: 1 }),
  );

  const second = await harness.windowLike.fetch!(makeRequest());
  expect(await second.json()).toEqual({ revision: 1 });
  await harness.handle.waitForPending();
  expect(call).toBe(2);
});

test('a compressed body that fails to decompress goes to the network without caching', async () => {
  let calls = 0;
  const harness = createHarness({
    fetchImpl: () => {
      calls += 1;
      return Promise.resolve(new Response('{"ok":true}', { status: 200 }));
    },
  });
  const response = await harness.windowLike.fetch!('/youtubei/v1/browse', {
    method: 'POST',
    headers: { 'content-encoding': 'gzip' },
    body: new Uint8Array([0x1f, 0x8b, 0x00, 0x01, 0x02, 0x03]),
  });
  expect(await response.json()).toEqual({ ok: true });
  await harness.handle.waitForPending();
  expect(calls).toBe(1);
  expect(harness.storage.records.size).toBe(0);
});

test('inspection leaves the compressed request sent to the network untouched', async () => {
  let seenInit: RequestInit | undefined;
  const harness = createHarness({
    fetchImpl: (_input, init) => {
      seenInit = init;
      return Promise.resolve(new Response('{"ok":true}', { status: 200 }));
    },
  });
  const body = compressedBrowseBody('untouched');
  const bytes = gzipBytes(JSON.stringify(body));
  const headers = new Headers({ 'content-encoding': 'gzip' });
  const init: RequestInit = { method: 'POST', headers, body: bytes };
  const response = await harness.windowLike.fetch!('/youtubei/v1/browse', init);
  expect(response.status).toBe(200);
  expect(seenInit).toBe(init);
  expect(seenInit?.headers).toBe(headers);
  expect(seenInit?.body).toBe(bytes);
});

test('prefetch from a compressed template sends uncompressed JSON without content-encoding', async () => {
  const requested: Array<{ url: string; init?: RequestInit }> = [];
  const harness = createHarness({
    prefetch: true,
    requestIdleCallback: () => 1,
    fetchImpl: (input, init) => {
      requested.push({ url: inputUrl(input), init });
      return Promise.resolve(
        new Response('{"prefetched":true}', { status: 200 }),
      );
    },
  });
  const body = {
    browseId: 'FEmusic_home',
    params: 'tab',
    context: { client: { hl: 'es', gl: 'MX' } },
  };
  const compressed = gzipBytes(JSON.stringify(body));
  const url = 'https://music.youtube.com/youtubei/v1/browse?alt=json';
  await harness.windowLike.fetch!(
    new Request(url, {
      method: 'POST',
      headers: {
        'authorization': 'Bearer test',
        'content-type': 'application/json',
        'content-encoding': 'gzip',
      },
      body: compressed,
    }),
  );
  await harness.handle.waitForPending();
  requested.length = 0;

  await harness.handle.runPrefetch();
  await harness.handle.waitForPending();
  expect(requested).toHaveLength(3);
  for (const entry of requested) {
    const headers = entry.init?.headers as Array<[string, string]>;
    expect(
      headers.some(([name]) => name.toLowerCase() === 'content-encoding'),
    ).toBe(false);
    expect(headers).toContainEqual(['authorization', 'Bearer test']);
    expect(headers).toContainEqual([
      'content-type',
      'application/json',
    ]);
    const rawBody = entry.init?.body;
    if (typeof rawBody !== 'string') {
      throw new Error('prefetch body must be a JSON string');
    }
    const parsed = JSON.parse(rawBody) as Record<string, unknown>;
    expect(typeof parsed.browseId).toBe('string');
  }
  const keys = (await harness.storage.entries()).map((entry) => entry.key);
  for (const browseId of [
    'FEmusic_home',
    'FEmusic_explore',
    'FEmusic_library_landing',
  ]) {
    expect(keys).toContain(
      harness.handle.buildCacheKey(
        { ...body, browseId, params: undefined },
        'account-1',
      ),
    );
  }
});

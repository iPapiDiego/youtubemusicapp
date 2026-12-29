export interface PageCacheRecord {
  key: string;
  body: string;
  size: number;
  createdAt: number;
  lastUsedAt: number;
}

export interface PageCacheMeta {
  key: string;
  size: number;
  createdAt: number;
  lastUsedAt: number;
}

export interface PageCacheStorage {
  get(key: string): Promise<PageCacheRecord | undefined>;
  put(record: PageCacheRecord): Promise<void>;
  touch(key: string, lastUsedAt: number): Promise<void>;
  delete(key: string): Promise<void>;
  entries(): Promise<PageCacheMeta[]>;
  clear(): Promise<void>;
  // Optional: lets invalidation list keys without reading every cached body.
  keys?(): Promise<string[]>;
}

export interface PageCacheDocumentLike {
  documentElement?: { hasAttribute(name: string): boolean } | null;
  querySelectorAll?: (selector: string) => ArrayLike<unknown>;
}

export interface PageCacheYtcfg {
  get?: (key: string) => unknown;
  data_?: Record<string, unknown>;
}

export interface PageCacheControl {
  clearCache(): Promise<void>;
  setPrefetch(enabled: boolean): void;
  dispose(): void;
}

export interface PageCacheWindowLike {
  location?: { href?: string };
  document?: PageCacheDocumentLike;
  fetch?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  Response?: typeof Response;
  DecompressionStream?: typeof DecompressionStream;
  indexedDB?: IDBFactory;
  ytcfg?: PageCacheYtcfg;
  requestIdleCallback?: (
    callback: () => void,
    options?: { timeout?: number },
  ) => number;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
  __pageCacheControl?: PageCacheControl;
  XMLHttpRequest?: { prototype: XMLHttpRequest };
}

export interface PageCacheEnv {
  window?: PageCacheWindowLike;
  document?: PageCacheDocumentLike;
  indexedDB?: IDBFactory;
  fetch?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  requestIdleCallback?: (
    callback: () => void,
    options?: { timeout?: number },
  ) => number;
  setTimeout?: (handler: () => void, timeout?: number) => unknown;
  now?: () => number;
  storage?: PageCacheStorage;
  getAccountId?: () => string | null;
  baseHref?: string;
}

export interface PageCacheInit {
  prefetch?: boolean;
}

export interface PageCacheHandle {
  clearCache(): Promise<void>;
  dispose(): void;
  isEligibleBrowse(url: string, method: string, bodyText: string): boolean;
  buildCacheKey(
    body: Record<string, unknown>,
    accountId: string | null | undefined,
  ): string | null;
  isExpired(
    entry: { createdAt: number; lastUsedAt?: number },
    at: number,
  ): boolean;
  selectLruEvictions(entries: PageCacheMeta[], maxBytes: number): string[];
  setPrefetch(enabled: boolean): void;
  runPrefetch(): Promise<void>;
  waitForPending(): Promise<void>;
  storage: PageCacheStorage;
  maxCacheBytes: number;
  maxEntryAgeMs: number;
  prefetchBrowseIds: string[];
}

export function installPageCache(
  env?: PageCacheEnv,
  init?: PageCacheInit,
): PageCacheHandle {
  const MAX_CACHE_BYTES = 1024 * 1024 * 1024;
  // Sliding expiry: an entry only expires after 30 days without being used
  // (lastUsedAt), not 30 days after it was created.
  const MAX_ENTRY_AGE_MS = 30 * 24 * 60 * 60 * 1000;
  const PREFETCH_INTERVAL_MS = 30 * 60 * 1000;
  const PURGE_BATCH_SIZE = 20;
  const PURGE_IDLE_TIMEOUT_MS = 5000;
  const PURGE_SPACING_MS = 1000;
  // Prefetch parses and re-serialises JSON on the renderer main thread, so it
  // waits until YouTube Music has been quiet (no SPA navigation) for this long.
  const NAVIGATION_QUIET_MS = 2000;
  const NAVIGATION_EVENTS = ['yt-navigate-start', 'yt-navigate-finish'];
  const PREFETCH_BROWSE_IDS = [
    'FEmusic_home',
    'FEmusic_explore',
    'FEmusic_library_landing',
  ];
  const DB_NAME = 'glassy-page-cache';
  const STORE_NAME = 'pages';
  const BROWSE_PATH = '/youtubei/v1/browse';

  const win = (env && env.window
    ? env.window
    : globalThis) as unknown as PageCacheWindowLike;
  const doc = env?.document ?? win.document;
  const now =
    env && typeof env.now === 'function' ? env.now : () => Date.now();

  const locationHref =
    env && typeof env.baseHref === 'string' && env.baseHref
      ? env.baseHref
      : typeof win.location?.href === 'string' && win.location.href
        ? win.location.href
        : 'https://music.youtube.com/';
  let baseOrigin = 'https://music.youtube.com';
  try {
    baseOrigin = new URL(locationHref).origin;
  } catch {}

  const createIdbStorage = (
    factory: IDBFactory | undefined,
  ): PageCacheStorage => {
    let dbPromise: Promise<IDBDatabase> | null = null;
    const openDb = (): Promise<IDBDatabase> => {
      if (!factory) return Promise.reject(new Error('IndexedDB unavailable'));
      if (!dbPromise) {
        dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
          const request = factory.open(DB_NAME, 1);
          request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
              db.createObjectStore(STORE_NAME, { keyPath: 'key' });
            }
          };
          request.onsuccess = () => resolve(request.result);
          request.onerror = () =>
            reject(request.error ?? new Error('IndexedDB open failed'));
          request.onblocked = () => reject(new Error('IndexedDB blocked'));
        });
        dbPromise.catch(() => {
          dbPromise = null;
        });
      }
      return dbPromise;
    };

    const run = async <T>(
      mode: IDBTransactionMode,
      op: (store: IDBObjectStore) => IDBRequest | null,
    ): Promise<T | undefined> => {
      const db = await openDb();
      return await new Promise<T | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, mode);
        const store = tx.objectStore(STORE_NAME);
        let result: T | undefined;
        const request = op(store);
        if (request) {
          request.onsuccess = () => {
            result = request.result as T;
          };
        }
        tx.oncomplete = () => resolve(result);
        tx.onerror = () =>
          reject(tx.error ?? new Error('IndexedDB transaction failed'));
        tx.onabort = () =>
          reject(tx.error ?? new Error('IndexedDB transaction aborted'));
      });
    };

    return {
      async get(key) {
        try {
          return await run<PageCacheRecord>('readonly', (store) =>
            store.get(key),
          );
        } catch {
          return undefined;
        }
      },
      async put(record) {
        try {
          await run<void>('readwrite', (store) => store.put(record));
        } catch {}
      },
      async touch(key, lastUsedAt) {
        try {
          const db = await openDb();
          await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            const store = tx.objectStore(STORE_NAME);
            const request = store.get(key);
            request.onsuccess = () => {
              const record = request.result as PageCacheRecord | undefined;
              if (record) {
                record.lastUsedAt = lastUsedAt;
                store.put(record);
              }
            };
            tx.oncomplete = () => resolve();
            tx.onerror = () =>
              reject(tx.error ?? new Error('IndexedDB transaction failed'));
            tx.onabort = () =>
              reject(tx.error ?? new Error('IndexedDB transaction aborted'));
          });
        } catch {}
      },
      async delete(key) {
        try {
          await run<void>('readwrite', (store) => store.delete(key));
        } catch {}
      },
      async entries() {
        try {
          const records = await run<PageCacheRecord[]>('readonly', (store) =>
            store.getAll(),
          );
          return (records ?? []).map((record) => ({
            key: record.key,
            size: record.size,
            createdAt: record.createdAt,
            lastUsedAt: record.lastUsedAt,
          }));
        } catch {
          return [];
        }
      },
      async keys() {
        try {
          const keys = await run<IDBValidKey[]>('readonly', (store) =>
            store.getAllKeys(),
          );
          return (keys ?? []).filter((key) => typeof key === 'string');
        } catch {
          return [];
        }
      },
      async clear() {
        try {
          await run<void>('readwrite', (store) => store.clear());
        } catch {}
      },
    };
  };

  const storage =
    env?.storage ?? createIdbStorage(env?.indexedDB ?? win.indexedDB);

  const byteSize = (text: string): number => {
    try {
      if (typeof TextEncoder === 'function') {
        return new TextEncoder().encode(text).length;
      }
    } catch {}
    return text.length;
  };

  const parseJsonObject = (text: string): Record<string, unknown> | null => {
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {}
    return null;
  };

  const isValidJson = (text: string): boolean => {
    try {
      JSON.parse(text);
      return true;
    } catch {
      return false;
    }
  };

  const cloneJsonRecord = (
    record: Record<string, unknown>,
  ): Record<string, unknown> => {
    try {
      const copy: unknown = JSON.parse(JSON.stringify(record));
      if (copy && typeof copy === 'object' && !Array.isArray(copy)) {
        return copy as Record<string, unknown>;
      }
    } catch {}
    return {};
  };

  const isValidBrowseBody = (
    body: Record<string, unknown> | null,
  ): body is Record<string, unknown> => {
    if (!body) return false;
    if (Object.prototype.hasOwnProperty.call(body, 'continuation')) {
      return false;
    }
    return typeof body.browseId === 'string' && body.browseId.length > 0;
  };

  const resolveBrowseUrl = (rawUrl: string): URL | null => {
    let url: URL;
    try {
      url = new URL(rawUrl, locationHref);
    } catch {
      return null;
    }
    if (url.origin !== baseOrigin) return null;
    const pathname = url.pathname.replace(/\/+$/, '');
    if (pathname !== BROWSE_PATH) return null;
    if (url.searchParams.has('continuation')) return null;
    return url;
  };

  const isEligibleBrowse = (
    rawUrl: string,
    method: string,
    bodyText: string,
  ): boolean => {
    if (String(method || 'GET').toUpperCase() !== 'POST') return false;
    if (!resolveBrowseUrl(rawUrl)) return false;
    if (typeof bodyText !== 'string' || bodyText.length === 0) return false;
    return isValidBrowseBody(parseJsonObject(bodyText));
  };

  const buildCacheKey = (
    body: Record<string, unknown>,
    accountId: string | null | undefined,
  ): string | null => {
    if (typeof accountId !== 'string' || accountId.length === 0) return null;
    if (!isValidBrowseBody(body)) return null;
    let client: Record<string, unknown> | null = null;
    if (
      body.context &&
      typeof body.context === 'object' &&
      !Array.isArray(body.context)
    ) {
      const clientValue = (body.context as Record<string, unknown>).client;
      if (
        clientValue &&
        typeof clientValue === 'object' &&
        !Array.isArray(clientValue)
      ) {
        client = clientValue as Record<string, unknown>;
      }
    }
    const hl = client && typeof client.hl === 'string' ? client.hl : '';
    const gl = client && typeof client.gl === 'string' ? client.gl : '';
    const params = typeof body.params === 'string' ? body.params : '';
    return JSON.stringify([
      'page-cache-v1',
      accountId,
      body.browseId,
      params,
      hl,
      gl,
    ]);
  };

  const lastUsedAtOf = (entry: {
    createdAt: number;
    lastUsedAt?: number;
  }): number =>
    typeof entry.lastUsedAt === 'number' && Number.isFinite(entry.lastUsedAt)
      ? entry.lastUsedAt
      : entry.createdAt;

  const isExpired = (
    entry: { createdAt: number; lastUsedAt?: number },
    at: number,
  ): boolean => at - lastUsedAtOf(entry) > MAX_ENTRY_AGE_MS;

  const selectLruEvictions = (
    entries: PageCacheMeta[],
    maxBytes: number,
  ): string[] => {
    let total = 0;
    for (const entry of entries) total += entry.size;
    if (total <= maxBytes) return [];
    const sorted = entries
      .slice()
      .sort(
        (a, b) => a.lastUsedAt - b.lastUsedAt || a.key.localeCompare(b.key),
      );
    const evicted: string[] = [];
    for (const entry of sorted) {
      if (total <= maxBytes) break;
      evicted.push(entry.key);
      total -= entry.size;
    }
    return evicted;
  };

  const pending = new Set<Promise<unknown>>();
  const track = (promise: Promise<unknown>): void => {
    pending.add(promise);
    promise.catch(() => undefined).finally(() => {
      pending.delete(promise);
    });
  };

  let writeQueue: Promise<void> = Promise.resolve();
  const enqueueWrite = (task: () => Promise<void>): Promise<void> => {
    const next = writeQueue.then(task).catch(() => undefined);
    writeQueue = next;
    return next;
  };

  let purgeQueued = false;
  let lruSweepQueued = false;

  // Background cache maintenance runs in small batches at idle moments. When
  // requestIdleCallback is unavailable, fall back to a spaced timeout. Only
  // use env.setTimeout when the environment also injects requestIdleCallback,
  // so harnesses that fake env.setTimeout just for prefetch retries stay
  // isolated from cache maintenance.
  const scheduleTimeoutTask = (
    task: () => void,
    delayMs: number,
  ): boolean => {
    try {
      if (
        env &&
        typeof env.requestIdleCallback === 'function' &&
        typeof env.setTimeout === 'function'
      ) {
        env.setTimeout(task, delayMs);
        return true;
      }
      if (typeof setTimeout === 'function') {
        setTimeout(task, delayMs);
        return true;
      }
      if (env && typeof env.setTimeout === 'function') {
        env.setTimeout(task, delayMs);
        return true;
      }
    } catch {}
    return false;
  };

  const scheduleIdleTask = (task: () => void): boolean => {
    try {
      if (env && typeof env.requestIdleCallback === 'function') {
        env.requestIdleCallback(task, { timeout: PURGE_IDLE_TIMEOUT_MS });
        return true;
      }
      if (typeof win.requestIdleCallback === 'function') {
        win.requestIdleCallback(task, { timeout: PURGE_IDLE_TIMEOUT_MS });
        return true;
      }
    } catch {}
    return scheduleTimeoutTask(task, PURGE_SPACING_MS);
  };

  const queuePurgeBatch = (delayMs?: number): void => {
    if (disposed || purgeQueued) return;
    purgeQueued = true;
    const run = (): void => {
      purgeQueued = false;
      if (disposed) return;
      track(runPurgeBatch().catch(() => undefined));
    };
    const scheduled =
      typeof delayMs === 'number'
        ? scheduleTimeoutTask(run, delayMs)
        : scheduleIdleTask(run);
    if (!scheduled) purgeQueued = false;
  };

  const deleteExpiredBatch = async (): Promise<boolean> => {
    if (disposed) return false;
    if (isNavigating()) {
      queuePurgeBatch(NAVIGATION_QUIET_MS);
      return false;
    }
    let entries: PageCacheMeta[];
    try {
      entries = await storage.entries();
    } catch {
      return false;
    }
    if (disposed) return false;
    if (isNavigating()) {
      queuePurgeBatch(NAVIGATION_QUIET_MS);
      return false;
    }
    const timestamp = now();
    const expired = entries
      .filter((entry) => isExpired(entry, timestamp))
      .sort(
        (a, b) =>
          lastUsedAtOf(a) - lastUsedAtOf(b) || a.key.localeCompare(b.key),
      );
    if (expired.length === 0) return false;
    const batch = expired.slice(0, PURGE_BATCH_SIZE);
    for (const entry of batch) {
      if (disposed) return false;
      if (isNavigating()) {
        queuePurgeBatch(NAVIGATION_QUIET_MS);
        return false;
      }
      try {
        await storage.delete(entry.key);
      } catch {}
    }
    return expired.length > PURGE_BATCH_SIZE;
  };

  const runPurgeBatch = async (): Promise<void> => {
    if (await deleteExpiredBatch()) queuePurgeBatch();
  };

  const queueLruSweep = (delayMs?: number): void => {
    if (disposed || lruSweepQueued) return;
    lruSweepQueued = true;
    const run = (): void => {
      lruSweepQueued = false;
      if (disposed) return;
      track(runLruSweep().catch(() => undefined));
    };
    const scheduled =
      typeof delayMs === 'number'
        ? scheduleTimeoutTask(run, delayMs)
        : scheduleIdleTask(run);
    if (!scheduled) lruSweepQueued = false;
  };

  const deleteLruBatch = async (): Promise<boolean> => {
    if (disposed) return false;
    if (isNavigating()) {
      queueLruSweep(NAVIGATION_QUIET_MS);
      return false;
    }
    let entries: PageCacheMeta[];
    try {
      entries = await storage.entries();
    } catch {
      return false;
    }
    if (disposed) return false;
    if (isNavigating()) {
      queueLruSweep(NAVIGATION_QUIET_MS);
      return false;
    }
    const evictions = selectLruEvictions(entries, MAX_CACHE_BYTES);
    if (evictions.length === 0) return false;
    const batch = evictions.slice(0, PURGE_BATCH_SIZE);
    for (const key of batch) {
      if (disposed) return false;
      if (isNavigating()) {
        queueLruSweep(NAVIGATION_QUIET_MS);
        return false;
      }
      try {
        await storage.delete(key);
      } catch {}
    }
    return evictions.length > PURGE_BATCH_SIZE;
  };

  const runLruSweep = async (): Promise<void> => {
    if (await deleteLruBatch()) queueLruSweep();
  };

  const enforceLru = (): void => {
    queueLruSweep();
  };

  // Each edit bumps the sequence and stamps the lists it touched. A response
  // whose request started before that stamp may be stale: it is neither stored
  // nor painted.
  let editSequence = 0;
  const editedAt = new Map<string, number>();
  const cacheKeyParts = (
    key: string,
  ): { accountId: string; browseId: string } | null => {
    try {
      const parts = JSON.parse(key) as unknown[];
      return { accountId: String(parts[1]), browseId: String(parts[2]) };
    } catch {
      return null;
    }
  };
  const editStamp = (accountId: string, browseId: string): string =>
    JSON.stringify([accountId, browseId]);
  const isStale = (key: string, startedAt: number): boolean => {
    const parts = cacheKeyParts(key);
    if (!parts) return false;
    const stamp = editedAt.get(editStamp(parts.accountId, parts.browseId));
    return stamp !== undefined && stamp > startedAt;
  };

  const writeCache = (
    key: string,
    bodyText: string,
    startedAt: number,
  ): Promise<void> =>
    enqueueWrite(async () => {
      if (isStale(key, startedAt)) return;
      const size = byteSize(bodyText);
      if (size > MAX_CACHE_BYTES) return;
      const timestamp = now();
      try {
        await storage.put({
          key,
          body: bodyText,
          size,
          createdAt: timestamp,
          lastUsedAt: timestamp,
        });
      } catch {
        return;
      }
      enforceLru();
    });

  const readAccountId = (): string | null => {
    if (env && typeof env.getAccountId === 'function') {
      try {
        const value = env.getAccountId();
        return typeof value === 'string' && value.length > 0 ? value : null;
      } catch {
        return null;
      }
    }
    try {
      const ytcfg = win.ytcfg;
      if (!ytcfg) return null;
      let value: unknown;
      if (typeof ytcfg.get === 'function') value = ytcfg.get('DATASYNC_ID');
      if ((typeof value !== 'string' || value.length === 0) && ytcfg.data_) {
        value = ytcfg.data_.DATASYNC_ID;
      }
      if (typeof value === 'number') value = String(value);
      return typeof value === 'string' && value.length > 0 ? value : null;
    } catch {
      return null;
    }
  };

  const makeJsonResponse = (bodyText: string): Response => {
    const ResponseCtor =
      typeof win.Response === 'function' ? win.Response : Response;
    return new ResponseCtor(bodyText, {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  };

  const headersToPairs = (headers: unknown): Array<[string, string]> => {
    const pairs: Array<[string, string]> = [];
    if (!headers) return pairs;
    try {
      if (Array.isArray(headers)) {
        for (const entry of headers) {
          if (Array.isArray(entry) && entry.length >= 2) {
            pairs.push([String(entry[0]), String(entry[1])]);
          }
        }
        return pairs;
      }
      if (typeof headers === 'object') {
        const headerLike = headers as {
          forEach?: (callback: (value: string, key: string) => void) => void;
          entries?: () => unknown;
        };
        if (
          typeof headerLike.forEach === 'function' &&
          typeof headerLike.entries === 'function'
        ) {
          headerLike.forEach((value, key) => {
            pairs.push([String(key), String(value)]);
          });
          return pairs;
        }
        const record = headers as Record<string, unknown>;
        for (const key of Object.keys(record)) {
          const value = record[key];
          if (typeof value === 'string') pairs.push([key, value]);
          else if (typeof value === 'number') pairs.push([key, String(value)]);
        }
      }
    } catch {}
    return pairs;
  };

  interface RequestLike {
    url: string;
    method: string;
    headers?: unknown;
    credentials?: RequestCredentials;
    clone(): {
      text(): Promise<string>;
      arrayBuffer?: () => Promise<ArrayBuffer>;
    };
  }

  type CompressionFormat = 'gzip' | 'deflate';

  const getDecompressionStreamCtor = (): typeof DecompressionStream | null => {
    const windowCtor = (
      win as unknown as { DecompressionStream?: unknown }
    ).DecompressionStream;
    if (typeof windowCtor === 'function') {
      return windowCtor as typeof DecompressionStream;
    }
    if (typeof DecompressionStream === 'function') {
      return DecompressionStream;
    }
    return null;
  };

  const headerValue = (
    headers: Array<[string, string]>,
    name: string,
  ): string | null => {
    const target = name.toLowerCase();
    const values: string[] = [];
    for (const [key, value] of headers) {
      if (key.toLowerCase() === target) values.push(value);
    }
    return values.length > 0 ? values.join(',') : null;
  };

  const parseContentEncoding = (
    headers: Array<[string, string]>,
  ): CompressionFormat[] | 'unsupported' | null => {
    const raw = headerValue(headers, 'content-encoding');
    if (raw === null) return null;
    const tokens = raw
      .split(',')
      .map((token) => token.trim().toLowerCase())
      .filter((token) => token.length > 0 && token !== 'identity');
    const formats: CompressionFormat[] = [];
    for (const token of tokens) {
      if (token === 'gzip' || token === 'x-gzip') formats.push('gzip');
      else if (token === 'deflate') formats.push('deflate');
      else return 'unsupported';
    }
    return formats;
  };

  const inflateBytes = async (
    bytes: Uint8Array,
    format: CompressionFormat,
  ): Promise<Uint8Array | null> => {
    const Ctor = getDecompressionStreamCtor();
    if (!Ctor) return null;
    try {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const source = new Blob([copy]).stream();
      const stream = source.pipeThrough(new Ctor(format));
      const buffer = await new Response(stream).arrayBuffer();
      return new Uint8Array(buffer);
    } catch {
      return null;
    }
  };

  const decodeBodyBytes = async (
    bytes: Uint8Array,
    encodings: CompressionFormat[] | null,
  ): Promise<Uint8Array | null> => {
    let decodings: CompressionFormat[];
    if (encodings && encodings.length > 0) {
      decodings = encodings;
    } else if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
      decodings = ['gzip'];
    } else {
      decodings = [];
    }
    let current = bytes;
    for (let index = decodings.length - 1; index >= 0; index -= 1) {
      const inflated = await inflateBytes(current, decodings[index]);
      if (!inflated) return null;
      current = inflated;
    }
    return current;
  };

  const decodeBodyText = (bytes: Uint8Array): string => {
    if (typeof TextDecoder === 'function') {
      return new TextDecoder().decode(bytes);
    }
    let text = '';
    for (let index = 0; index < bytes.length; index += 1) {
      text += String.fromCharCode(bytes[index]);
    }
    return text;
  };

  const extractRequestBody = async (
    init: RequestInit | undefined,
    requestLike: RequestLike | null,
    needsBytes: boolean,
  ): Promise<{ bytes: Uint8Array } | { text: string } | null> => {
    const initBody = init?.body;
    if (initBody !== undefined && initBody !== null) {
      if (typeof initBody === 'string') {
        if (!needsBytes) return { text: initBody };
        if (typeof TextEncoder !== 'function') return null;
        return { bytes: new TextEncoder().encode(initBody) };
      }
      if (initBody instanceof ArrayBuffer) {
        return { bytes: new Uint8Array(initBody) };
      }
      if (ArrayBuffer.isView(initBody)) {
        return {
          bytes: new Uint8Array(
            initBody.buffer,
            initBody.byteOffset,
            initBody.byteLength,
          ),
        };
      }
      if (typeof Blob === 'function' && initBody instanceof Blob) {
        try {
          return { bytes: new Uint8Array(await initBody.arrayBuffer()) };
        } catch {
          return null;
        }
      }
      if (
        typeof URLSearchParams === 'function' &&
        initBody instanceof URLSearchParams
      ) {
        return { text: initBody.toString() };
      }
      return null;
    }
    if (!requestLike) return null;
    try {
      const cloned = requestLike.clone();
      if (typeof cloned.arrayBuffer === 'function') {
        return { bytes: new Uint8Array(await cloned.arrayBuffer()) };
      }
      const text = await cloned.text();
      return { text };
    } catch {
      return null;
    }
  };

  const isRequestLike = (value: unknown): value is RequestLike => {
    if (!value || typeof value !== 'object') return false;
    const candidate = value as { url?: unknown; method?: unknown };
    return (
      typeof candidate.url === 'string' && typeof candidate.method === 'string'
    );
  };

  const previousFetch = win.fetch;
  const nativeFetch: (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => Promise<Response> =
    env && typeof env.fetch === 'function'
      ? env.fetch
      : (input, init) => {
          if (typeof previousFetch !== 'function') {
            return Promise.reject(new Error('fetch unavailable'));
          }
          return previousFetch.call(win, input, init);
        };

  let template: {
    url: string;
    headers: Array<[string, string]>;
    credentials?: RequestCredentials;
    body: Record<string, unknown>;
  } | null = null;
  let prefetchEnabled = init?.prefetch !== false;
  let lastPrefetchAt = 0;
  let prefetchScheduled = false;
  let disposed = false;
  let lastNavigationAt = -Infinity;
  let prefetchDeferred = false;

  const isWindowVisible = (): boolean => {
    const root = doc?.documentElement;
    if (!root || typeof root.hasAttribute !== 'function') return true;
    return !root.hasAttribute('data-video-surface-detached');
  };

  const storeJsonText = async (
    key: string,
    text: string,
    startedAt: number,
  ): Promise<void> => {
    if (!isValidJson(text)) return;
    await writeCache(key, text, startedAt);
  };

  const isNavigating = (): boolean =>
    now() - lastNavigationAt < NAVIGATION_QUIET_MS;

  // Retry once the navigation quiet window has passed. Does not consume the
  // 30 min throttle, so the prefetch still happens once the page settles.
  const deferPrefetch = (): void => {
    if (prefetchDeferred) return;
    const retry = (): void => {
      prefetchDeferred = false;
      if (disposed) return;
      track(runPrefetch().catch(() => undefined));
    };
    // Call env.setTimeout as a method so it keeps its `this`.
    if (env && typeof env.setTimeout === 'function') {
      prefetchDeferred = true;
      env.setTimeout(retry, NAVIGATION_QUIET_MS);
    } else if (typeof setTimeout === 'function') {
      prefetchDeferred = true;
      setTimeout(retry, NAVIGATION_QUIET_MS);
    }
  };

  const markNavigation = (): void => {
    lastNavigationAt = now();
  };

  const runPrefetch = async (): Promise<void> => {
    if (disposed || !prefetchEnabled || !template) return;
    if (!isWindowVisible()) return;
    const startedAt = now();
    if (startedAt - lastPrefetchAt < PREFETCH_INTERVAL_MS) return;
    if (isNavigating()) {
      deferPrefetch();
      return;
    }
    const accountId = readAccountId();
    if (!accountId) return;
    lastPrefetchAt = startedAt;
    const baseBody = cloneJsonRecord(template.body);
    const baseUrl = template.url;
    const baseHeaders = template.headers
      .filter(([key]) => {
        const normalized = key.toLowerCase();
        return (
          normalized !== 'content-encoding' && normalized !== 'content-length'
        );
      })
      .map(([key, value]) => [key, value] as [string, string]);
    const baseCredentials = template.credentials;
    for (const browseId of PREFETCH_BROWSE_IDS) {
      if (disposed || !prefetchEnabled || !isWindowVisible()) return;
      if (isNavigating()) {
        // Navigation started mid-run: stop and redo the run once it is quiet.
        lastPrefetchAt = 0;
        deferPrefetch();
        return;
      }
      const body = cloneJsonRecord(baseBody);
      body.browseId = browseId;
      delete body.params;
      delete body.continuation;
      const key = buildCacheKey(body, accountId);
      if (!key) continue;
      const requestInit: RequestInit = {
        method: 'POST',
        headers: baseHeaders.map(
          ([headerName, headerValue]) =>
            [headerName, headerValue] as [string, string],
        ),
        body: JSON.stringify(body),
      };
      if (baseCredentials) requestInit.credentials = baseCredentials;
      try {
        const startedSequence = editSequence;
        const response = await nativeFetch(baseUrl, requestInit);
        if (response && response.status === 200) {
          const text = await response.text();
          await storeJsonText(key, text, startedSequence);
        }
      } catch {}
    }
  };

  const schedulePrefetch = (): void => {
    if (disposed || !prefetchEnabled || prefetchScheduled) return;
    prefetchScheduled = true;
    const run = (): void => {
      prefetchScheduled = false;
      track(runPrefetch().catch(() => undefined));
    };
    try {
      if (env && typeof env.requestIdleCallback === 'function') {
        env.requestIdleCallback(run, { timeout: 5000 });
        return;
      }
      if (typeof win.requestIdleCallback === 'function') {
        win.requestIdleCallback(run, { timeout: 5000 });
        return;
      }
      if (typeof setTimeout === 'function') {
        setTimeout(run, 2000);
        return;
      }
      prefetchScheduled = false;
    } catch {
      prefetchScheduled = false;
    }
  };

  const setPrefetch = (enabled: boolean): void => {
    prefetchEnabled = enabled === true;
    if (prefetchEnabled) schedulePrefetch();
  };

  const clearCache = async (): Promise<void> => {
    try {
      await storage.clear();
    } catch {}
  };

  interface BrowseRequestInfo {
    url: string;
    body: Record<string, unknown>;
    accountId: string;
    headers: Array<[string, string]>;
    credentials?: RequestCredentials;
  }

  const resolveInputUrl = (input: RequestInfo | URL): string => {
    if (typeof input === 'string') return input;
    if (input && typeof input === 'object') {
      const candidate = input as { url?: unknown; href?: unknown };
      if (typeof candidate.url === 'string') return candidate.url;
      if (typeof candidate.href === 'string') return candidate.href;
    }
    return '';
  };

  const inspectBrowseRequest = async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<BrowseRequestInfo | null> => {
    if (!input) return null;
    const requestLike = isRequestLike(input) ? input : null;
    const method = String(
      init?.method ?? requestLike?.method ?? 'GET',
    ).toUpperCase();
    if (method !== 'POST') return null;
    const rawUrl = requestLike ? requestLike.url : resolveInputUrl(input);
    const url = resolveBrowseUrl(rawUrl);
    if (!url) return null;
    const read = await readJsonRequest(input, init);
    if (!read || !isValidBrowseBody(read.body)) return null;
    const accountId = readAccountId();
    if (!accountId) return null;
    const credentials = init?.credentials ?? requestLike?.credentials;
    return {
      url: url.href,
      body: read.body,
      accountId,
      headers: read.headers,
      credentials,
    };
  };

  const readJsonRequest = async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<{
    body: Record<string, unknown>;
    headers: Array<[string, string]>;
  } | null> => {
    const requestLike = isRequestLike(input) ? input : null;
    const headersSource =
      init && init.headers !== undefined ? init.headers : requestLike?.headers;
    const headers = headersToPairs(headersSource);
    const encodings = parseContentEncoding(headers);
    if (encodings === 'unsupported') return null;
    const extracted = await extractRequestBody(
      init,
      requestLike,
      Boolean(encodings && encodings.length > 0),
    );
    if (!extracted) return null;
    let bodyText: string;
    if ('text' in extracted) {
      bodyText = extracted.text;
    } else {
      const decoded = await decodeBodyBytes(extracted.bytes, encodings);
      if (!decoded) return null;
      bodyText = decodeBodyText(decoded);
    }
    if (!bodyText) return null;
    const body = parseJsonObject(bodyText);
    return body ? { body, headers } : null;
  };

  const captureTemplate = (info: BrowseRequestInfo): void => {
    template = {
      url: info.url,
      headers: info.headers.map(
        ([key, value]) => [key, value] as [string, string],
      ),
      credentials: info.credentials,
      body: cloneJsonRecord(info.body),
    };
  };

  // ---- Live refresh of the open playlist ----
  type Renderer = Record<string, unknown>;
  const SHELF_TAG = 'ytmusic-playlist-shelf-renderer';
  const REPAINT_RETRY_DELAYS_MS = [500, 1500, 4000];
  const latestRevalidation = new Map<string, number>();
  let revalidationSequence = 0;

  const asRecord = (value: unknown): Renderer | null =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Renderer)
      : null;

  const findShelf = (node: unknown, depth: number): Renderer | null => {
    if (depth > 12 || !node || typeof node !== 'object') return null;
    const own = asRecord(asRecord(node)?.musicPlaylistShelfRenderer);
    if (own) return own;
    for (const child of Object.values(node as Renderer)) {
      const found = findShelf(child, depth + 1);
      if (found) return found;
    }
    return null;
  };

  const collectText = (node: unknown, out: string[]): void => {
    if (!node || typeof node !== 'object') return;
    for (const [name, value] of Object.entries(node as Renderer)) {
      if (name === 'text' && typeof value === 'string') out.push(value);
      else collectText(value, out);
    }
  };

  // What the user sees of each song. Tracking params, tokens and thumbnail URLs
  // change on every response and are left out. null = cannot compare safely.
  const listSignature = (contents: unknown): string[] | null => {
    if (!Array.isArray(contents)) return null;
    const signature: string[] = [];
    for (const entry of contents) {
      if (asRecord(entry)?.continuationItemRenderer) continue;
      const song = asRecord(asRecord(entry)?.musicResponsiveListItemRenderer);
      const ids = asRecord(song?.playlistItemData);
      if (!song || typeof ids?.videoId !== 'string') return null;
      const texts: string[] = [];
      collectText(song.flexColumns, texts);
      collectText(song.fixedColumns, texts);
      signature.push(
        JSON.stringify([
          ids.videoId,
          ids.playlistSetVideoId,
          song.musicItemRendererDisplayPolicy,
          texts,
        ]),
      );
    }
    return signature;
  };

  // Returns false only when the shelf is not on screen (yet), to retry.
  const repaintShelf = (served: Renderer, fresh: Renderer): boolean => {
    const before = JSON.stringify(listSignature(served.contents));
    const elements = Array.from(doc?.querySelectorAll?.(SHELF_TAG) ?? []);
    let found = false;
    for (const element of elements) {
      const target = element as { data?: unknown };
      const live = asRecord(target.data);
      if (!live || live.playlistId !== served.playlistId) continue;
      found = true;
      // The screen must still show exactly what the cache served. Extra items
      // mean continuations were loaded (or the user edited the list), and
      // replacing them would drop songs and move the scroll.
      if (JSON.stringify(listSignature(live.contents)) !== before) continue;
      const next: Renderer = { ...live, contents: fresh.contents };
      if (fresh.continuations) next.continuations = fresh.continuations;
      else delete next.continuations;
      target.data = next;
    }
    return found;
  };

  const refreshOpenList = (
    key: string,
    servedText: string,
    freshText: string,
    startedAt: number,
    revalidation: number,
  ): void => {
    const served = findShelf(parseJsonObject(servedText), 0);
    const fresh = findShelf(parseJsonObject(freshText), 0);
    if (!served || !fresh) return;
    if (typeof served.playlistId !== 'string') return;
    if (served.playlistId !== fresh.playlistId) return;
    const before = listSignature(served.contents);
    const after = listSignature(fresh.contents);
    if (!before || !after) return;
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    const attempt = (retry: number): void => {
      if (disposed || isStale(key, startedAt)) return;
      if (latestRevalidation.get(key) !== revalidation) return;
      try {
        if (repaintShelf(served, fresh)) return;
      } catch {
        return;
      }
      if (retry < REPAINT_RETRY_DELAYS_MS.length) {
        scheduleTimeoutTask(
          () => attempt(retry + 1),
          REPAINT_RETRY_DELAYS_MS[retry],
        );
      }
    };
    attempt(0);
  };

  // ---- Invalidation after edits ----
  const EDIT_PATHS = [
    '/youtubei/v1/browse/edit_playlist',
    '/youtubei/v1/like/like',
    '/youtubei/v1/like/dislike',
    '/youtubei/v1/like/removelike',
    '/youtubei/v1/playlist/create',
    '/youtubei/v1/playlist/delete',
  ];
  const LIBRARY_BROWSE_IDS = [
    'FEmusic_library_landing',
    'FEmusic_liked_playlists',
    'FEmusic_liked_albums',
  ];
  const SONG_ONLY_ACTION = /^ACTION_(ADD_VIDEO|REMOVE_VIDEO|MOVE_VIDEO)/;

  const resolveEditPath = (input: RequestInfo | URL): string | null => {
    const rawUrl = isRequestLike(input) ? input.url : resolveInputUrl(input);
    try {
      const url = new URL(rawUrl, locationHref);
      if (url.origin !== baseOrigin) return null;
      const path = url.pathname.replace(/\/+$/, '');
      return EDIT_PATHS.includes(path) ? path : null;
    } catch {
      return null;
    }
  };

  const affectedBrowseIds = (
    path: string,
    body: Record<string, unknown>,
  ): string[] => {
    const listId = (value: unknown): string[] =>
      typeof value === 'string' && value
        ? ['VL' + value.replace(/^VL/, '')]
        : [];
    if (path.endsWith('/playlist/create')) return LIBRARY_BROWSE_IDS;
    if (path.endsWith('/playlist/delete')) {
      return [...listId(body.playlistId), ...LIBRARY_BROWSE_IDS];
    }
    if (path.endsWith('/edit_playlist')) {
      const actions = Array.isArray(body.actions) ? body.actions : [];
      const songsOnly = actions.every((action) =>
        SONG_ONLY_ACTION.test(String(asRecord(action)?.action)),
      );
      return [
        ...listId(body.playlistId),
        ...(songsOnly ? [] : LIBRARY_BROWSE_IDS),
      ];
    }
    const target = asRecord(body.target);
    if (target?.videoId) return ['VLLM', 'FEmusic_liked_videos'];
    if (target?.playlistId) {
      return [...listId(target.playlistId), ...LIBRARY_BROWSE_IDS];
    }
    return [];
  };

  const invalidate = async (
    accountId: string,
    browseIds: string[],
  ): Promise<void> => {
    if (browseIds.length === 0) return;
    editSequence += 1;
    for (const browseId of browseIds) {
      editedAt.set(editStamp(accountId, browseId), editSequence);
    }
    await enqueueWrite(async () => {
      const keys = storage.keys
        ? await storage.keys()
        : (await storage.entries()).map((entry) => entry.key);
      for (const key of keys) {
        const parts = cacheKeyParts(key);
        if (parts?.accountId !== accountId) continue;
        if (browseIds.includes(parts.browseId)) await storage.delete(key);
      }
    });
  };

  let pendingInvalidation: Promise<void> = Promise.resolve();

  // Shared by fetch and XMLHttpRequest: drop what a successful edit touched.
  const applyEdit = (
    path: string,
    body: Record<string, unknown>,
    accountId: string,
    responseText: string,
  ): Promise<void> => {
    const result = parseJsonObject(responseText);
    const failed =
      !result ||
      Boolean(result.error) ||
      (typeof result.status === 'string' &&
        result.status !== 'STATUS_SUCCEEDED');
    if (failed) return Promise.resolve();
    return invalidate(accountId, affectedBrowseIds(path, body));
  };

  // YouTube Music's networkManager sends edits with XMLHttpRequest.
  const xhrPrototype = win.XMLHttpRequest?.prototype as unknown as
    | Record<'open' | 'send' | 'setRequestHeader', (...args: unknown[]) => void>
    | undefined;
  const xhrOriginal = xhrPrototype && {
    open: xhrPrototype.open,
    send: xhrPrototype.send,
    setRequestHeader: xhrPrototype.setRequestHeader,
  };
  const xhrEdits = new WeakMap<
    XMLHttpRequest,
    { path: string; headers: Array<[string, string]> }
  >();
  const readXhrText = (xhr: XMLHttpRequest): string => {
    if (xhr.responseType === 'json') return JSON.stringify(xhr.response);
    if (xhr.responseType === 'arraybuffer') {
      return decodeBodyText(new Uint8Array(xhr.response as ArrayBuffer));
    }
    return xhr.responseText;
  };
  const watchXhrEdit = (
    xhr: XMLHttpRequest,
    body: Document | XMLHttpRequestBodyInit | null | undefined,
  ): void => {
    const edit = xhrEdits.get(xhr);
    const accountId = edit && readAccountId();
    if (!edit || !accountId) return;
    const request = readJsonRequest(edit.path, {
      body: body as BodyInit,
      headers: edit.headers,
    }).catch(() => null);
    xhr.addEventListener('load', () => {
      if (disposed || xhr.status !== 200) return;
      let text: string;
      try {
        text = readXhrText(xhr);
      } catch {
        return;
      }
      pendingInvalidation = request.then((parsed) =>
        parsed
          ? applyEdit(edit.path, parsed.body, accountId, text)
          : undefined,
      );
      track(pendingInvalidation);
    });
  };
  const patchedOpen = function (
    this: XMLHttpRequest,
    ...args: unknown[]
  ): void {
    const path = resolveEditPath(String(args[1]));
    if (path) xhrEdits.set(this, { path, headers: [] });
    else xhrEdits.delete(this);
    Reflect.apply(xhrOriginal!.open, this, args);
  };
  const patchedSetRequestHeader = function (
    this: XMLHttpRequest,
    name: string,
    value: string,
  ): void {
    xhrEdits.get(this)?.headers.push([name, value]);
    Reflect.apply(xhrOriginal!.setRequestHeader, this, [name, value]);
  };
  const patchedSend = function (
    this: XMLHttpRequest,
    body?: Document | XMLHttpRequestBodyInit | null,
  ): void {
    try {
      watchXhrEdit(this, body);
    } catch {}
    Reflect.apply(xhrOriginal!.send, this, [body]);
  };

  const fetchEdit = async (
    path: string,
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    // Read the body before the request consumes it.
    const request = await readJsonRequest(input, init).catch(() => null);
    const accountId = readAccountId();
    const response = await nativeFetch(input, init);
    if (request && accountId && response?.status === 200) {
      try {
        const text = await response.clone().text();
        await applyEdit(path, request.body, accountId, text);
      } catch {}
    }
    return response;
  };

  const triggerRevalidate = (
    input: RequestInfo | URL,
    init: RequestInit | undefined,
    key: string,
    servedText: string,
  ): void => {
    let promise: Promise<void>;
    const startedAt = editSequence;
    const revalidation = ++revalidationSequence;
    latestRevalidation.set(key, revalidation);
    try {
      promise = Promise.resolve(nativeFetch(input, init))
        .then(async (response) => {
          if (!response || response.status !== 200) return;
          const text = await response.text();
          await storeJsonText(key, text, startedAt);
          refreshOpenList(key, servedText, text, startedAt, revalidation);
        })
        .catch(() => undefined);
    } catch {
      return;
    }
    track(promise);
  };

  const cacheResponseClone = (
    key: string,
    response: Response,
    startedAt: number,
  ): void => {
    let cloned: Response;
    try {
      cloned = response.clone();
    } catch {
      return;
    }
    const promise = cloned
      .text()
      .then(async (text) => {
        await storeJsonText(key, text, startedAt);
      })
      .catch(() => undefined);
    track(promise);
  };

  const patchedFetch = async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const editPath = resolveEditPath(input);
    if (editPath) return fetchEdit(editPath, input, init);
    const info = await inspectBrowseRequest(input, init).catch(() => null);
    if (info) {
      const key = buildCacheKey(info.body, info.accountId);
      if (key) {
        try {
          captureTemplate(info);
          schedulePrefetch();
        } catch {}
        await pendingInvalidation.catch(() => undefined);
        let entry: PageCacheRecord | undefined;
        try {
          entry = await storage.get(key);
        } catch {
          entry = undefined;
        }
        if (entry && !isExpired(entry, now()) && typeof entry.body === 'string') {
          try {
            track(
              Promise.resolve(storage.touch(key, now())).catch(() => undefined),
            );
          } catch {}
          triggerRevalidate(input, init, key, entry.body);
          try {
            return makeJsonResponse(entry.body);
          } catch {}
        } else if (entry) {
          // Expired entries still waiting for the gradual purge are never
          // served as fresh: treat them as a miss, drop the single entry and
          // let the network answer.
          try {
            await storage.delete(key);
          } catch {}
        }
        const startedAt = editSequence;
        const response = await nativeFetch(input, init);
        if (response && response.status === 200) {
          try {
            cacheResponseClone(key, response, startedAt);
          } catch {}
        }
        return response;
      }
    }
    return nativeFetch(input, init);
  };

  let control: PageCacheControl | null = null;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    try {
      if (win.fetch === patchedFetch) win.fetch = previousFetch;
    } catch {}
    try {
      if (xhrPrototype && xhrPrototype.send === patchedSend) {
        Object.assign(xhrPrototype, xhrOriginal);
      }
    } catch {}
    try {
      if (win.__pageCacheControl === control) {
        delete win.__pageCacheControl;
      }
    } catch {}
    template = null;
    try {
      for (const type of NAVIGATION_EVENTS) {
        win.removeEventListener?.(type, markNavigation);
      }
    } catch {}
  };
  control = { clearCache, setPrefetch, dispose };

  try {
    if (
      win.__pageCacheControl &&
      typeof win.__pageCacheControl.dispose === 'function'
    ) {
      win.__pageCacheControl.dispose();
    }
  } catch {}

  if (typeof win.fetch === 'function' || (env && typeof env.fetch === 'function')) {
    try {
      win.fetch = patchedFetch;
    } catch {}
  }
  try {
    if (xhrPrototype) {
      Object.assign(xhrPrototype, {
        open: patchedOpen,
        send: patchedSend,
        setRequestHeader: patchedSetRequestHeader,
      });
    }
  } catch {}
  try {
    win.__pageCacheControl = control;
  } catch {}
  try {
    for (const type of NAVIGATION_EVENTS) {
      win.addEventListener?.(type, markNavigation);
    }
  } catch {}

  queuePurgeBatch();
  schedulePrefetch();

  return {
    clearCache,
    dispose,
    isEligibleBrowse,
    buildCacheKey,
    isExpired,
    selectLruEvictions,
    setPrefetch,
    runPrefetch,
    waitForPending: async () => {
      while (pending.size > 0) {
        await Promise.allSettled(Array.from(pending));
      }
      await writeQueue;
    },
    storage,
    maxCacheBytes: MAX_CACHE_BYTES,
    maxEntryAgeMs: MAX_ENTRY_AGE_MS,
    prefetchBrowseIds: PREFETCH_BROWSE_IDS.slice(),
  };
}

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

  get(key: string) {
    return Promise.resolve(this.records.get(key));
  }

  put(record: PageCacheRecord) {
    this.records.set(record.key, { ...record });
    return Promise.resolve();
  }

  touch() {
    return Promise.resolve();
  }

  delete(key: string) {
    this.records.delete(key);
    return Promise.resolve();
  }

  entries(): Promise<PageCacheMeta[]> {
    return Promise.resolve(Array.from(this.records.values()));
  }

  clear() {
    this.records.clear();
    return Promise.resolve();
  }
}

const item = (videoId: string, tracking = 't') => ({
  musicResponsiveListItemRenderer: {
    trackingParams: tracking,
    playlistItemData: { videoId, playlistSetVideoId: 'set-' + videoId },
    flexColumns: [
      {
        musicResponsiveListItemFlexColumnRenderer: {
          text: { runs: [{ text: 'Song ' + videoId }] },
        },
      },
    ],
  },
});

const more = (token: string) => ({ continuationItemRenderer: { token } });

const shelf = (contents: unknown[], playlistId = 'PL1') => ({
  playlistId,
  contents,
});

const page = (renderer: unknown, tracking = 'x') =>
  JSON.stringify({
    trackingParams: tracking,
    contents: {
      twoColumnBrowseResultsRenderer: {
        secondaryContents: {
          sectionListRenderer: {
            contents: [{ musicPlaylistShelfRenderer: renderer }],
          },
        },
      },
    },
  });

const ids = (data: { contents: ReturnType<typeof item>[] }) =>
  data.contents
    .map(
      (entry) =>
        entry.musicResponsiveListItemRenderer?.playlistItemData.videoId,
    )
    .filter(Boolean);

const createHarness = (XMLHttpRequest?: unknown) => {
  const storage = new MemoryStorage();
  const server = {
    pages: new Map<string, string>(),
    edit: { status: 200, body: '{"status":"STATUS_SUCCEEDED"}' },
    hold: null as Promise<void> | null,
  };
  const timers: Array<() => void> = [];
  const shelves: Array<{ data: unknown }> = [];
  let writes = 0;
  const windowLike: PageCacheWindowLike = {
    location: { href: 'https://music.youtube.com/' },
    document: {
      documentElement: { hasAttribute: () => false },
      querySelectorAll: (selector: string) =>
        selector === 'ytmusic-playlist-shelf-renderer' ? shelves : [],
    },
    ytcfg: { get: (key) => (key === 'DATASYNC_ID' ? 'account-1' : undefined) },
    XMLHttpRequest: XMLHttpRequest as PageCacheWindowLike['XMLHttpRequest'],
  };
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    if ((input as string).endsWith('/browse')) {
      const { browseId } = JSON.parse(init?.body as string) as {
        browseId: string;
      };
      const body = server.pages.get(browseId) ?? '{}';
      const hold = server.hold;
      if (hold) await hold;
      return new Response(body, { status: 200 });
    }
    return new Response(server.edit.body, { status: server.edit.status });
  };
  windowLike.fetch = fetchImpl;
  const handle = installPageCache(
    {
      window: windowLike,
      document: windowLike.document,
      storage,
      fetch: fetchImpl,
      setTimeout: (task) => timers.push(task),
      requestIdleCallback: () => 0,
    },
    { prefetch: false },
  );
  const post = (path: string, body: unknown) =>
    windowLike.fetch!('/youtubei/v1/' + path, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  return {
    handle,
    storage,
    server,
    timers,
    post,
    browse: async (browseId: string) =>
      (await post('browse', { browseId })).text(),
    open: (data: unknown) => {
      let current = data;
      const element = {
        get data() {
          return current;
        },
        set data(value: unknown) {
          writes += 1;
          current = value;
        },
      };
      shelves.push(element);
      return element as { data: ReturnType<typeof shelf> };
    },
    writes: () => writes,
    cachedIds: () =>
      Array.from(storage.records.keys()).map(
        (key) => (JSON.parse(key) as string[])[2],
      ),
  };
};

// Loads `first` into the cache, then serves it from cache while the network
// answers `second`, with the shelf on screen showing what was served.
const revisit = async (first: unknown, second: unknown, live = first) => {
  const h = createHarness();
  h.server.pages.set('VLPL1', page(first));
  await h.browse('VLPL1');
  await h.handle.waitForPending();
  const element = h.open(structuredClone(live));
  h.server.pages.set('VLPL1', page(second, 'y'));
  await h.browse('VLPL1');
  await h.handle.waitForPending();
  return { ...h, element };
};

test('C1: the open list is refreshed when the network brings changes', async () => {
  const { element, writes } = await revisit(
    shelf([item('a')]),
    shelf([item('a'), item('b')]),
  );
  expect(ids(element.data as never)).toEqual(['a', 'b']);
  expect(writes()).toBe(1);
});

test('C3: volatile fields and continuation tokens do not repaint', async () => {
  const { writes } = await revisit(
    shelf([item('a', '1'), more('one')]),
    shelf([item('a', '2'), more('two')]),
  );
  expect(writes()).toBe(0);
});

test('a list with loaded continuations is left alone', async () => {
  const { writes } = await revisit(
    shelf([item('a'), more('one')]),
    shelf([item('b'), more('two')]),
    shelf([item('a'), item('z')]),
  );
  expect(writes()).toBe(0);
});

test('a first page with a continuation is refreshed before scrolling', async () => {
  const { element } = await revisit(
    shelf([item('a'), more('one')]),
    shelf([item('b'), more('two')]),
  );
  expect(element.data.contents).toEqual([item('b'), more('two')]);
});

test('items that cannot be compared are not repainted', async () => {
  const { writes } = await revisit(
    shelf([{ unknownRenderer: { a: 1 } }]),
    shelf([{ unknownRenderer: { a: 2 } }]),
  );
  expect(writes()).toBe(0);
});

test('another open list is never overwritten', async () => {
  const { writes } = await revisit(
    shelf([item('a')]),
    shelf([item('a'), item('b')]),
    shelf([item('a')], 'OTHER'),
  );
  expect(writes()).toBe(0);
});

test('a list rendered late is refreshed on a bounded retry', async () => {
  const h = createHarness();
  h.server.pages.set('VLPL1', page(shelf([item('a')])));
  await h.browse('VLPL1');
  await h.handle.waitForPending();
  h.server.pages.set('VLPL1', page(shelf([item('b')])));
  await h.browse('VLPL1');
  await h.handle.waitForPending();
  const element = h.open(shelf([item('a')]));
  let runs = 0;
  while (h.timers.length > 0 && runs < 20) {
    h.timers.shift()!();
    runs += 1;
  }
  expect(ids(element.data as never)).toEqual(['b']);
  expect(runs).toBeLessThan(10);
});

const seed = async (...browseIds: string[]) => {
  const h = createHarness();
  for (const browseId of browseIds) {
    h.server.pages.set(browseId, page(shelf([item('a')])));
    await h.browse(browseId);
  }
  await h.handle.waitForPending();
  return h;
};

test('C2: a successful playlist edit drops only that list', async () => {
  const h = await seed('VLPL1', 'VLPL2', 'FEmusic_library_landing');
  await h.post('browse/edit_playlist', {
    playlistId: 'PL1',
    actions: [{ action: 'ACTION_ADD_VIDEO', addedVideoId: 'b' }],
  });
  expect(h.cachedIds()).toEqual(['VLPL2', 'FEmusic_library_landing']);
});

test('C2: a failed edit keeps the cache', async () => {
  const h = await seed('VLPL1');
  const body = { playlistId: 'PL1', actions: [] };
  h.server.edit = { status: 500, body: '{}' };
  await h.post('browse/edit_playlist', body);
  h.server.edit = { status: 200, body: '{"status":"STATUS_FAILED"}' };
  await h.post('browse/edit_playlist', body);
  expect(h.cachedIds()).toEqual(['VLPL1']);
});

test('C2: liking a song drops Liked Music only', async () => {
  const h = await seed('VLLM', 'VLPL1');
  h.server.edit = { status: 200, body: '{}' };
  await h.post('like/like', { target: { videoId: 'b' } });
  expect(h.cachedIds()).toEqual(['VLPL1']);
});

test('C2: creating and deleting playlists drops the library', async () => {
  const h = await seed('FEmusic_liked_playlists', 'VLPL1', 'VLPL2');
  h.server.edit = { status: 200, body: '{"playlistId":"PL9"}' };
  await h.post('playlist/create', { title: 'n' });
  expect(h.cachedIds()).toEqual(['VLPL1', 'VLPL2']);
  await h.post('playlist/delete', { playlistId: 'PL1' });
  expect(h.cachedIds()).toEqual(['VLPL2']);
});

test('C2: an older revalidation in flight cannot store or paint stale data', async () => {
  const h = await seed('VLPL1');
  const element = h.open(shelf([item('a')]));
  h.server.pages.set('VLPL1', page(shelf([item('stale')])));
  let release = () => {};
  h.server.hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  await h.browse('VLPL1');
  await h.post('browse/edit_playlist', { playlistId: 'PL1', actions: [] });
  release();
  await h.handle.waitForPending();
  expect(h.cachedIds()).toEqual([]);
  expect(ids(element.data as never)).toEqual(['a']);
});

// YouTube Music's networkManager sends edits with XMLHttpRequest, not fetch.
const createXhr = () =>
  class FakeXhr {
    status = 0;
    responseType = '';
    responseText = '';
    onLoad: Array<() => void> = [];
    reply = { status: 200, body: '{"status":"STATUS_SUCCEEDED"}' };
    open(..._args: string[]) {}
    setRequestHeader(..._args: string[]) {}
    addEventListener(type: string, listener: () => void) {
      if (type === 'load') this.onLoad.push(listener);
    }
    send(..._args: unknown[]) {
      this.status = this.reply.status;
      this.responseText = this.reply.body;
      for (const listener of this.onLoad) listener();
    }
  };

const sendXhr = (Xhr: ReturnType<typeof createXhr>, reply?: string) => {
  const xhr = new Xhr();
  if (reply) xhr.reply.body = reply;
  xhr.open('POST', '/youtubei/v1/browse/edit_playlist?alt=json');
  xhr.setRequestHeader('Content-Type', 'application/json');
  xhr.send(JSON.stringify({ playlistId: 'PL1', actions: [] }));
};

test('C2: an edit sent with XMLHttpRequest drops that list', async () => {
  const Xhr = createXhr();
  const h = createHarness(Xhr);
  for (const browseId of ['VLPL1', 'VLPL2']) {
    h.server.pages.set(browseId, page(shelf([item('a')])));
    await h.browse(browseId);
  }
  await h.handle.waitForPending();
  sendXhr(Xhr, '{"status":"STATUS_FAILED"}');
  await h.handle.waitForPending();
  expect(h.cachedIds()).toEqual(['VLPL1', 'VLPL2']);
  h.server.pages.set('VLPL1', page(shelf([item('new')])));
  sendXhr(Xhr);
  // Opening the list right away must already miss the old copy.
  expect(await h.browse('VLPL1')).toContain('new');
  await h.handle.waitForPending();
  h.handle.dispose();
  expect(Xhr.prototype.send.toString()).toContain('this.onLoad');
});

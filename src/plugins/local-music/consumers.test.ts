import { expect, test } from '@playwright/test';

import { createCoverLoader } from './cover-loader';

import {
  getLocalPlayback,
  onLocalPlayback,
  parseLocalNowPlaying,
  setLocalPlayback,
} from '../../providers/local-playback';
import { createPresenceLifecycle } from '../discord/presence-lifecycle';

import type { SongInfo, SongInfoCallback } from '../../providers/song-info';

test('como mucho tres carátulas a la vez', async () => {
  let active = 0;
  let peak = 0;
  const releases: (() => void)[] = [];
  const load = createCoverLoader(
    (url) =>
      new Promise<string>((resolve) => {
        peak = Math.max(peak, ++active);
        releases.push(() => {
          active--;
          resolve(url);
        });
      }),
  );
  const all = Array.from({ length: 10 }, (_, i) => load(`id${i}`));
  let done = false;
  const finished = Promise.all(all).then(() => (done = true));
  while (!done) {
    releases.shift()?.();
    await new Promise((resolve) => setImmediate(resolve));
  }
  await finished;
  expect(peak).toBe(3);
});

test('la canción local se valida y se recorta', () => {
  expect(parseLocalNowPlaying({ id: '../x', title: 'a' })).toBeNull();
  const seen: unknown[] = [];
  const off = onLocalPlayback((song) => seen.push(song));
  setLocalPlayback(null);
  setLocalPlayback({
    id: 'abcdefghijklmnop',
    title: 'x'.repeat(2000),
    duration: -1,
  });
  expect(getLocalPlayback()).toMatchObject({ duration: 0, paused: false });
  expect(getLocalPlayback()?.title).toHaveLength(1024);
  setLocalPlayback(null);
  off();
  expect(seen).toHaveLength(2);
});

test('Discord: lo local sustituye a YouTube y después se restaura', () => {
  const youtube = { title: 'yt' } as SongInfo;
  const generic = { title: 'Música local', songDuration: 3 } as SongInfo;
  let local: SongInfo | null = null;
  let changed = () => {};
  let fromYoutube: SongInfoCallback = () => {};
  const shown: string[] = [];
  const lifecycle = createPresenceLifecycle();
  lifecycle.start({
    service: {
      connect: () => {},
      isConnected: () => true,
      updateActivity: (song) => shown.push(song.title),
      cleanup: () => {},
    },
    enabled: true,
    showErrorDialog: false,
    songs: {
      register: (callback) => (fromYoutube = callback),
      unregister: () => {},
      current: () => youtube,
    },
    local: {
      current: () => local,
      subscribe: (listener) => {
        changed = listener;
        return () => {};
      },
    },
    app: { on: () => {}, off: () => {} },
    ipc: { on: () => {}, send: () => {} },
  });
  local = generic;
  changed();
  fromYoutube(youtube, 'peard:play-or-paused' as never);
  local = null;
  changed();
  expect(shown).toEqual(['Música local', 'yt']);
});

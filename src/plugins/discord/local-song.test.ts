import { expect, test } from '@playwright/test';

import { discordLocalActivity } from './local-song';
import { createPresenceLifecycle } from './presence-lifecycle';

import type { LocalNowPlaying } from '@/providers/local-playback';
import type { SongInfo } from '@/providers/song-info';

const local: LocalNowPlaying = {
  id: 'id-local-0123456789abcd',
  title: 'Take On Me',
  artist: 'a-ha',
  album: 'Hunting High and Low',
  duration: 200,
  elapsed: 12,
  paused: false,
  shuffle: false,
  repeat: 'off',
};

test('muestra título, artista, álbum, tiempo y el logo público, sin enlaces', () => {
  const song = discordLocalActivity(local, true)!;

  expect(song).toMatchObject({
    title: 'Take On Me',
    artist: 'a-ha',
    album: 'Hunting High and Low',
    songDuration: 200,
    elapsedSeconds: 12,
    isPaused: false,
    imageSrc:
      'https://raw.githubusercontent.com/iPapiDiego/youtubemusicapp/main/assets/icon.png',
  });
  expect(song.url).toBeUndefined();
  expect(song.artistUrl).toBeUndefined();
});

test('cada canción tiene un identificador distinto', () => {
  const other = discordLocalActivity(
    { ...local, id: 'otra-id-0123456789abcd' },
    true,
  )!;

  expect(other.videoId).not.toBe(discordLocalActivity(local, true)!.videoId);
});

test('apagada: solo «Música local», como antes', () => {
  const song = discordLocalActivity(local, false)!;

  expect(song).toMatchObject({ title: 'Música local', artist: '' });
  expect(song.album).toBeUndefined();
  expect(song.imageSrc).toBeUndefined();
  expect(JSON.stringify(song)).not.toMatch(/Take|a-ha|Hunting/);
});

test('sin canción local no hay nada', () => {
  expect(discordLocalActivity(null, true)).toBeNull();
});

const setup = () => {
  let current: LocalNowPlaying | null = local;
  let notify = () => {};
  const updates: SongInfo[] = [];
  const youtube = { videoId: 'yt', title: 'Y', artist: 'Z' } as SongInfo;
  createPresenceLifecycle().start({
    service: {
      connect: () => {},
      isConnected: () => true,
      updateActivity: (song) => updates.push(song),
      cleanup: () => {},
    },
    enabled: true,
    showErrorDialog: false,
    songs: {
      register: () => {},
      unregister: () => {},
      current: () => youtube,
    },
    local: {
      current: () => discordLocalActivity(current, true),
      subscribe: (listener) => {
        notify = listener;
        return () => {};
      },
    },
    app: { on: () => {}, off: () => {} },
    ipc: { on: () => {}, send: () => {} },
  });
  return {
    updates,
    play: (next: LocalNowPlaying | null) => {
      current = next;
      notify();
    },
  };
};

test('cambiar de canción local de igual duración actualiza enseguida', () => {
  const { updates, play } = setup();
  play(local);
  play({ ...local, id: 'otra-id-0123456789abcd', title: 'Otra', elapsed: 0 });

  expect(updates.map((song) => song.title)).toEqual(['Take On Me', 'Otra']);
});

test('pausa, adelantar y parar se publican enseguida', () => {
  const { updates, play } = setup();
  play(local);
  play({ ...local, paused: true });
  play({ ...local, paused: true, elapsed: 90 });
  play({ ...local, elapsed: 90 });
  play({ ...local, elapsed: 150 });
  play(null);

  expect(updates.map((song) => [song.isPaused, song.elapsedSeconds])).toEqual([
    [false, 12],
    [true, 12],
    [true, 90],
    [false, 90],
    [false, 150],
    [undefined, undefined],
  ]);
  expect(updates.at(-1)?.videoId).toBe('yt');
});

test('el avance normal no publica cada segundo', () => {
  const { updates, play } = setup();
  play(local);
  play({ ...local, elapsed: 13 });

  expect(updates).toHaveLength(1);
});

import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { expect, test } from '@playwright/test';

import { createCoverFinder, pickArtwork, searchTerm } from './cover-search';
import { discordLocalActivity } from './local-song';

import type { LocalNowPlaying } from '@/providers/local-playback';

const ART =
  'https://is1-ssl.mzstatic.com/image/thumb/Music/v4/ab/cover.png/100x100bb.jpg';
const BIG = ART.replace('100x100bb', '512x512bb');

const song: LocalNowPlaying = {
  id: 'id-local-0123456789abcd',
  title: 'Alive [NCS Release]',
  artist: 'Itro & Kontinuum',
  album: 'Album privado',
  duration: 248,
  elapsed: 3,
  paused: false,
  shuffle: false,
  repeat: 'off',
};

const result = (over: Record<string, unknown> = {}) => ({
  artistName: 'Itro & Kontinuum',
  trackName: 'Alive',
  collectionName: 'Alive - Single',
  trackTimeMillis: 248320,
  artworkUrl100: ART,
  ...over,
});

const newFile = () =>
  path.join(mkdtempSync(path.join(tmpdir(), 'cover-')), 'covers.json');

const wait = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

const setup = (file = newFile(), status = 200) => {
  const state = {
    current: song as LocalNowPlaying | null,
    wanted: true,
    connected: true,
    found: 0,
    requests: [] as { url: string; init: RequestInit }[],
    release: undefined as (() => void) | undefined,
    hold: false,
  };
  const finder = createCoverFinder({
    fetch: async (url, init) => {
      state.requests.push({ url, init });
      if (state.hold) {
        await new Promise<void>((resolve) => (state.release = resolve));
      }
      return new Response(JSON.stringify({ results: [result()] }), { status });
    },
    file,
    wanted: () => state.wanted,
    connected: () => state.connected,
    current: () => state.current,
    onFound: () => state.found++,
    delayMs: 5,
    gapMs: 0,
  });
  const play = (next: LocalNowPlaying | null) => {
    state.current = next;
    return finder.coverFor(next);
  };
  return { state, finder, play, file };
};

test('solo salen título y artista, sin credenciales ni redirecciones', async () => {
  const { state, play, file } = setup();
  expect(play(song)).toBeUndefined();
  await wait();

  const [{ url, init }] = state.requests;
  const sent = new URL(url);
  expect(sent.origin).toBe('https://itunes.apple.com');
  expect([...sent.searchParams.keys()].sort()).toEqual([
    'entity',
    'limit',
    'media',
    'term',
  ]);
  expect(sent.searchParams.get('term')).toBe('Itro Kontinuum Alive');
  expect(init).toMatchObject({ credentials: 'omit', redirect: 'error' });
  expect(JSON.stringify(init.headers)).not.toMatch(/Glassy|YouTube|Electron/i);

  expect(state.found).toBe(1);
  expect(play(song)).toBe(BIG);
  expect(discordLocalActivity(song, true, play(song))?.imageSrc).toBe(BIG);
  expect(readFileSync(file, 'utf8')).not.toMatch(/Alive|Itro|privado/);
});

test('coincidencia estricta y dominio de imágenes', () => {
  expect(pickArtwork(song, [result()])).toBe(BIG);
  expect(
    pickArtwork({ ...song, title: 'Álive (feat. Kontinuum)', artist: 'ITRO' }, [
      result({ artistName: 'Itro, Kontinuum' }),
    ]),
  ).toBe(BIG);
  for (const over of [
    { trackName: 'Alive (Remix)' },
    { trackName: 'Alive (Live)' },
    { trackName: 'Alive (VIP)' },
    { collectionName: 'Remixes' },
    { artistName: 'Itro' },
    { trackTimeMillis: 300000 },
    { artworkUrl100: 'https://example.com/a/100x100bb.jpg' },
    { artworkUrl100: ART.replace('https:', 'http:') },
  ]) {
    expect(pickArtwork(song, [result(over)]), JSON.stringify(over)).toBeNull();
  }
  expect(searchTerm({ ...song, artist: '' })).toBeNull();
  expect(searchTerm({ ...song, artist: 'Artista desconocido' })).toBeNull();
});

test('no busca en pausa, apagado ni sin Discord', async () => {
  const { state, play } = setup();
  play({ ...song, paused: true });
  state.wanted = false;
  play(song);
  state.wanted = true;
  state.connected = false;
  play(song);
  await wait();
  expect(state.requests).toHaveLength(0);
});

test('saltar cancela lo pendiente y lo tardío no cambia la actual', async () => {
  const { state, play } = setup();
  play(song);
  play({ ...song, title: 'Otra' });
  play(null);
  await wait();
  expect(state.requests).toHaveLength(0);

  state.hold = true;
  play(song);
  await wait();
  const next = { ...song, id: 'otra', title: 'Otra' };
  expect(play(next)).toBeUndefined();
  expect(state.requests[0].init.signal?.aborted).toBe(true);
  state.release?.();
  await wait(1);
  expect(state.found).toBe(0);
  expect(play(next)).toBeUndefined();
});

test('apagar la opción quita la carátula guardada', async () => {
  const { state, play, file } = setup();
  play(song);
  await wait();
  state.wanted = false;
  expect(play(song)).toBeUndefined();

  const again = setup(file);
  expect(again.play(song)).toBe(BIG);
  await wait();
  expect(again.state.requests).toHaveLength(0);
});

test('429: pausa sin insistir y no se guarda como no encontrada', async () => {
  const { state, play, file } = setup(newFile(), 429);
  play(song);
  await wait();
  play(song);
  play({ ...song, title: 'Otra' });
  await wait();
  expect(state.requests).toHaveLength(1);
  expect(setup(file).play(song)).toBeUndefined();
  expect(() => readFileSync(file)).toThrow();
});

test('caché dañada: se empieza de cero', async () => {
  const file = newFile();
  writeFileSync(file, '{roto');
  const { play } = setup(file);
  play(song);
  await wait();
  expect(play(song)).toBe(BIG);
});

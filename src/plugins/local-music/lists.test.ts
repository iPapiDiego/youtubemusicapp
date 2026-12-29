import { EventEmitter } from 'node:events';
import { rename } from 'node:fs/promises';
import path from 'node:path';

import { expect, test } from '@playwright/test';

import { LOCAL_LISTS, LOCAL_PAGE } from './channels';
import { createLocalEngine, type EngineAudio } from './engine';
import { scanFolders } from './library';
import { LocalMusicService } from './service';
import { put, tempDir, wav } from './test-fixtures';

import { validLocalMusicInvoke } from '../../security/local-music-ipc';

import type { LibraryIndex } from './types';
import type { Worker } from 'node:worker_threads';

const serviceFor = (dataDir: string, choices: string[] = []) =>
  new LocalMusicService({
    dataDir,
    workerPath: 'unused',
    choose: () => Promise.resolve(choices.shift()),
    notify: () => {},
    workerFactory: (
      _file,
      input: { roots: string[]; previous: LibraryIndex },
    ) => {
      const worker = new EventEmitter() as Worker;
      let canceled = false;
      worker.terminate = () => {
        canceled = true;
        return Promise.resolve(0);
      };
      setImmediate(() => {
        scanFolders(input.roots, { previous: input.previous }).then((index) => {
          if (!canceled) worker.emit('message', { type: 'done', index });
        });
      });
      return worker;
    },
  });

const settled = (service: LocalMusicService) =>
  expect.poll(() => service.state().scanning).toBe(false);

/** «Musica» (sueltas, Pop y Rock con fondo) y otra carpeta llamada «Rock». */
const library = async () => {
  const parent = await tempDir();
  const musica = path.join(parent, 'Musica');
  const rock = path.join(parent, 'Viejo', 'Rock');
  await put(musica, 'suelta.wav', wav());
  await put(musica, 'Pop/p1.wav', wav());
  await put(musica, 'Rock/r1.wav', wav());
  await put(musica, 'Rock/en vivo/r2.wav', wav());
  await put(rock, 'v1.wav', wav());
  return { parent, musica, rock, dataDir: await tempDir() };
};

const open = async () => {
  const files = await library();
  const service = serviceFor(files.dataDir, [files.musica, files.rock]);
  await service.start();
  await service.chooseFolder();
  await settled(service);
  await service.chooseFolder();
  await settled(service);
  await expect.poll(() => service.page().total).toBe(5);
  return { ...files, service };
};

const titles = (service: LocalMusicService, list: string) =>
  service.page({ list }).tracks.map((track) => track.title);
const find = (service: LocalMusicService, name: string, detail = '') =>
  service.lists().find((l) => l.name === name && l.detail === detail)!;

test('las subcarpetas de primer nivel son listas y cada canción sale en una', async () => {
  const { service, parent } = await open();
  try {
    const lists = service.lists();
    expect(lists.map((l) => [l.name, l.detail, l.count, l.subfolder])).toEqual([
      ['Musica', '', 1, false],
      ['Pop', '', 1, true],
      ['Rock', 'Musica', 2, true],
      ['Rock', 'Viejo', 1, false],
    ]);
    expect(find(service, 'Pop').folderName).toBe('Musica');
    expect(find(service, 'Pop').folderId).toBe(
      find(service, 'Musica').folderId,
    );
    const ids = lists.flatMap((l) =>
      service.page({ list: l.id }).tracks.map((track) => track.id),
    );
    expect(ids).toHaveLength(5);
    expect(new Set(ids).size).toBe(5);
    expect(lists.every((l) => /^[A-Za-z0-9_-]{24}$/.test(l.id))).toBe(true);
    expect(JSON.stringify(lists)).not.toContain(parent);
    expect(JSON.stringify(lists)).not.toContain(path.sep);
  } finally {
    await service.stop();
  }
});

test('la página de una lista solo tiene sus canciones, con búsqueda y orden', async () => {
  const { service } = await open();
  try {
    const rock = find(service, 'Rock', 'Musica').id;
    expect(titles(service, rock)).toEqual(['r1', 'r2']);
    expect(service.page({ list: rock, search: 'r2' }).total).toBe(1);
    expect(service.page({ list: rock, search: 'p1' }).total).toBe(0);
    expect(service.page({ list: rock, offset: 1, limit: 1 })).toMatchObject({
      total: 2,
      tracks: [{ title: 'r2' }],
    });
  } finally {
    await service.stop();
  }
});

test('un id de lista desconocido o mal formado no devuelve nada', async () => {
  const { service, musica } = await open();
  try {
    for (const list of ['../x', musica, 'short', '', 'A'.repeat(24)])
      expect(service.page({ list }).total).toBe(0);
    for (const list of ['../x', musica, 'short', '', 7, null, {}])
      expect(validLocalMusicInvoke(LOCAL_PAGE, [{ list }])).toBe(false);
    expect(
      validLocalMusicInvoke(LOCAL_PAGE, [{ list: service.lists()[0].id }]),
    ).toBe(true);
    expect(validLocalMusicInvoke(LOCAL_LISTS, [])).toBe(true);
    expect(validLocalMusicInvoke(LOCAL_LISTS, [musica])).toBe(false);
  } finally {
    await service.stop();
  }
});

test('la cola es la lista que se reproduce', async () => {
  const { service } = await open();
  try {
    const events: Record<string, (() => void)[]> = {};
    const audio = {
      src: '',
      currentTime: 0,
      duration: 1,
      paused: true,
      play() {
        audio.paused = false;
        return Promise.resolve();
      },
      pause() {
        audio.paused = true;
      },
      load() {},
      removeAttribute() {
        audio.src = '';
      },
      addEventListener(type: string, listener: () => void) {
        (events[type] ??= []).push(listener);
      },
    };
    const engine = createLocalEngine({
      audio: audio satisfies EngineAudio,
      youtube: { pause: () => {}, isPaused: () => true },
      prepare: () => {},
      ownerChanged: () => {},
      setTimer: () => 0,
      clearTimer: () => {},
    });
    const { tracks } = service.page({ list: find(service, 'Rock', 'Musica').id });
    engine.play(tracks);
    const ended = () => events.ended.forEach((listener) => listener());
    expect(engine.state().track?.title).toBe('r1');
    // Mirar otra lista no toca la cola.
    service.page({ list: find(service, 'Pop').id });
    ended();
    expect(engine.state().track?.title).toBe('r2');
    ended();
    expect(engine.state().track?.title).toBe('r2');
    expect(engine.state().queue.map((t) => t.title)).toEqual(['r1', 'r2']);
  } finally {
    await service.stop();
  }
});

test('lo ya guardado sigue valiendo y el disco desconectado atenúa la lista', async () => {
  const { service, dataDir, rock } = await open();
  const before = service.lists();
  const trackIds = service.page().tracks.map((track) => track.id);
  await service.stop();
  const next = serviceFor(dataDir);
  try {
    await rename(rock, `${rock}-fuera`);
    await next.start();
    await settled(next);
    expect(next.page().tracks.map((track) => track.id)).toEqual(trackIds);
    expect(next.lists().map((l) => l.id)).toEqual(before.map((l) => l.id));
    expect(find(next, 'Rock', 'Viejo')).toMatchObject({
      available: false,
      count: 1,
    });
    expect(find(next, 'Pop').available).toBe(true);
    await rename(`${rock}-fuera`, rock);
    await next.checkAvailability();
    await settled(next);
    await expect
      .poll(() => find(next, 'Rock', 'Viejo').available)
      .toBe(true);
    expect(next.page().tracks.map((track) => track.id)).toEqual(trackIds);
  } finally {
    await next.stop();
  }
});

test('quitar la carpeta que las contiene quita todas sus listas', async () => {
  const { service } = await open();
  try {
    await service.removeFolder(find(service, 'Pop').folderId);
    await settled(service);
    expect(service.lists().map((l) => [l.name, l.detail])).toEqual([
      ['Rock', ''],
    ]);
  } finally {
    await service.stop();
  }
});

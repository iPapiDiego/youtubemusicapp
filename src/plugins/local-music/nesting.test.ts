import { EventEmitter } from 'node:events';
import { rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { expect, test } from '@playwright/test';

import { saveIndex } from './index-store';
import { scanFolders } from './library';
import { LocalMusicService } from './service';
import { put, tempDir, wav } from './test-fixtures';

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

const library = async () => {
  const parent = await tempDir();
  const musica = path.join(parent, 'Musica');
  await put(musica, 'suelta.wav', wav());
  await put(musica, '2019/a.wav', wav());
  await put(musica, 'NCS/b.wav', wav());
  await put(path.join(parent, 'Musica2'), 'c.wav', wav());
  return { parent, musica, dataDir: await tempDir() };
};

const ids = (service: LocalMusicService) =>
  Object.fromEntries(
    service.page().tracks.map((track) => [track.title, track.id]),
  );
const folders = (service: LocalMusicService) =>
  service
    .state()
    .folders.map((folder) => folder.name)
    .sort();
const lists = (service: LocalMusicService) =>
  service.lists().map((list) => [list.name, list.count, list.subfolder]);

const add = async (service: LocalMusicService) => {
  const state = await service.chooseFolder();
  await settled(service);
  return state;
};

test('añadir la carpeta que contiene otras las absorbe sin cortar nada', async () => {
  const { parent, musica, dataDir } = await library();
  const service = serviceFor(dataDir, [
    path.join(musica, '2019'),
    path.join(musica, 'NCS'),
    path.join(parent, 'Musica2'),
    musica,
  ]);
  try {
    await service.start();
    for (let i = 0; i < 3; i++) await add(service);
    const before = ids(service);
    await service.chooseFolder();
    // Antes de releer, la canción que suena ya se sigue sirviendo.
    for (const id of Object.values(before))
      expect(await service.resolve(id)).toBeDefined();
    await settled(service);
    expect(folders(service)).toEqual(['Musica', 'Musica2']);
    expect(service.page().total).toBe(4);
    expect(ids(service)).toMatchObject(before);
    expect(lists(service)).toEqual([
      ['2019', 1, true],
      ['Musica', 1, false],
      ['Musica2', 1, false],
      ['NCS', 1, true],
    ]);
  } finally {
    await service.stop();
  }
  const next = serviceFor(dataDir);
  try {
    await next.start();
    await settled(next);
    expect(folders(next)).toEqual(['Musica', 'Musica2']);
  } finally {
    await next.stop();
  }
});

test('una carpeta que ya está dentro de otra no se añade y se avisa', async () => {
  const { musica, dataDir } = await library();
  const service = serviceFor(dataDir, [musica, path.join(musica, 'NCS')]);
  try {
    await service.start();
    expect((await add(service)).inside).toBeUndefined();
    const before = ids(service);
    const state = await add(service);
    expect(state.inside).toBe('Musica');
    expect(folders(service)).toEqual(['Musica']);
    expect(ids(service)).toEqual(before);
    expect(service.state().inside).toBeUndefined();
  } finally {
    await service.stop();
  }
});

/** Lo que guardaba la versión anterior: las dos carpetas a la vez. */
const saved = async () => {
  const files = await library();
  const child = path.join(files.musica, 'NCS');
  const index = await scanFolders([files.musica, child]);
  await saveIndex(path.join(files.dataDir, 'local-music-index.json'), index);
  await writeFile(
    path.join(files.dataDir, 'local-music-folders.json'),
    JSON.stringify({
      version: 1,
      folders: [
        { id: 'child-000000000000', path: child },
        { id: 'parent-00000000000', path: files.musica },
      ],
    }),
  );
  const before = Object.fromEntries(
    index.entries.map((entry) => [entry.title, entry.id]),
  );
  return { ...files, before };
};

test('una configuración con solapes se corrige al arrancar', async () => {
  const { dataDir, before } = await saved();
  const service = serviceFor(dataDir);
  try {
    await service.start();
    await expect.poll(() => folders(service)).toEqual(['Musica']);
    await settled(service);
    expect(service.page().total).toBe(3);
    expect(ids(service)).toEqual(before);
  } finally {
    await service.stop();
  }
});

test('con el disco desconectado no se pierde nada', async () => {
  const { musica, dataDir, before } = await saved();
  await rename(musica, `${musica}-fuera`);
  const service = serviceFor(dataDir);
  try {
    await service.start();
    await settled(service);
    await expect.poll(() => folders(service)).toEqual(['Musica']);
    await settled(service);
    expect(ids(service)).toEqual(before);
    expect(service.page().tracks.every((track) => !track.available)).toBe(true);
    await rename(`${musica}-fuera`, musica);
    await service.checkAvailability();
    await settled(service);
    await expect
      .poll(() => service.page().tracks.every((track) => track.available))
      .toBe(true);
    expect(ids(service)).toEqual(before);
  } finally {
    await service.stop();
  }
});

test('las mayúsculas las decide el sistema de archivos', async () => {
  const { musica, dataDir } = await library();
  const other = path.join(path.dirname(musica), 'MUSICA');
  const same = await stat(other).then(
    () => true,
    () => false,
  );
  test.skip(!same, 'sistema de archivos que distingue mayúsculas');
  const service = serviceFor(dataDir, [
    path.join(musica, 'NCS'),
    other,
    path.join(musica, '2019'),
  ]);
  try {
    await service.start();
    await add(service);
    const before = ids(service);
    await add(service);
    expect(service.state().folders).toHaveLength(1);
    expect(ids(service)).toMatchObject(before);
    expect((await add(service)).inside).toBeDefined();
    expect(service.page().total).toBe(3);
  } finally {
    await service.stop();
  }
});

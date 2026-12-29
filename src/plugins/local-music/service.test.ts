import { EventEmitter } from 'node:events';
import { access, chmod, rename, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { expect, test } from '@playwright/test';

import { scanFolders } from './library';
import { LocalMusicService } from './service';
import { put, tempDir, wav } from './test-fixtures';

import type { LibraryIndex } from './types';
import type { Worker } from 'node:worker_threads';

test('folders stay private and recover their track IDs after disconnect', async () => {
  const parent = await tempDir();
  const folder = path.join(parent, 'Album');
  const dataDir = await tempDir();
  await put(folder, 'a.wav', wav());
  let scans = 0;
  const notifications: unknown[] = [];
  const service = new LocalMusicService({
    dataDir,
    workerPath: 'unused',
    choose: () => Promise.resolve(folder),
    notify: (state) => notifications.push(state),
    workerFactory: (
      _file,
      input: { roots: string[]; previous: LibraryIndex },
    ) => {
      scans++;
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
  try {
    await service.start();
    expect(scans).toBe(0);
    const selected = await service.chooseFolder();
    expect(selected.folders).toHaveLength(1);
    expect(selected.folders[0].name).toBe('Album');
    await expect.poll(() => service.state().scanning).toBe(false);
    const first = service.page({ limit: 1, order: 'artist' });
    expect(first.total).toBe(1);
    const id = first.tracks[0].id;
    expect(JSON.stringify([selected, first, notifications])).not.toContain(
      parent,
    );
    await rename(folder, `${folder}-offline`);
    await service.checkAvailability();
    await expect.poll(() => service.state().scanning).toBe(false);
    expect(service.state().warning).toBe('folder-unavailable');
    expect(service.page().tracks[0]).toMatchObject({ id, available: false });
    expect(await service.resolve(id)).toBeUndefined();
    await rename(`${folder}-offline`, folder);
    await service.checkAvailability();
    await expect.poll(() => service.state().scanning).toBe(false);
    expect(service.state().warning).toBeNull();
    expect(service.page().tracks[0]).toMatchObject({ id, available: true });
    const outside = await tempDir();
    await put(outside, 'private.wav', wav());
    await rename(folder, `${folder}-replaced`);
    await symlink(outside, folder);
    await service.checkAvailability();
    await expect.poll(() => service.state().scanning).toBe(false);
    expect(service.state().warning).toBe('folder-unavailable');
    expect(service.page().tracks.map((track) => track.title)).toEqual(['a']);
    await service.removeFolder(selected.folders[0].id);
    expect(service.page().total).toBe(0);
    expect(await service.resolve(id)).toBeUndefined();
  } finally {
    await service.stop();
  }
});

test('a saved folder starts offline and recovers without opening the dialog', async () => {
  const parent = await tempDir();
  const folder = path.join(parent, 'Disk');
  const dataDir = await tempDir();
  await put(folder, 'song.wav', wav());
  const factory = (
    _file: string,
    input: { roots: string[]; previous: LibraryIndex },
  ): Worker => {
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
  };
  const first = new LocalMusicService({
    dataDir,
    workerPath: 'unused',
    choose: () => Promise.resolve(folder),
    notify: () => {},
    workerFactory: factory,
  });
  await first.start();
  await first.chooseFolder();
  await expect.poll(() => first.state().scanning).toBe(false);
  const id = first.page().tracks[0].id;
  await first.stop();
  await rename(folder, `${folder}-offline`);
  const next = new LocalMusicService({
    dataDir,
    workerPath: 'unused',
    choose: () => Promise.reject(new Error('dialog unexpectedly opened')),
    notify: () => {},
    workerFactory: factory,
  });
  try {
    await next.start();
    await expect.poll(() => next.state().scanning).toBe(false);
    expect(next.state().warning).toBe('folder-unavailable');
    expect(next.page().tracks[0]).toMatchObject({ id, available: false });
    await rename(`${folder}-offline`, folder);
    await next.checkAvailability();
    await expect.poll(() => next.state().scanning).toBe(false);
    expect(next.page().tracks[0]).toMatchObject({ id, available: true });
  } finally {
    await next.stop();
  }
});

test('repeated scan requests wait for the previous worker to terminate', async () => {
  const folder = await tempDir();
  const dataDir = await tempDir();
  const workers: Worker[] = [];
  let finishTermination!: () => void;
  const termination = new Promise<void>((resolve) => {
    finishTermination = resolve;
  });
  const service = new LocalMusicService({
    dataDir,
    workerPath: 'unused',
    choose: () => Promise.resolve(folder),
    notify: () => {},
    workerFactory: () => {
      const worker = new EventEmitter() as Worker;
      const number = workers.push(worker);
      worker.terminate = async () => {
        if (number === 1) await termination;
        return 0;
      };
      return worker;
    },
  });
  try {
    await service.start();
    await service.chooseFolder();
    await expect.poll(() => workers.length).toBe(1);
    for (let i = 0; i < 30; i++) service.rescan();
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(workers).toHaveLength(1);
    finishTermination();
    await expect.poll(() => workers.length).toBe(2);
    workers[1].emit('message', {
      type: 'done',
      index: { version: 1, entries: [] },
    });
    await expect.poll(() => service.state().scanning).toBe(false);
  } finally {
    finishTermination();
    await service.stop();
  }
});

test('library pages search and sort without returning private paths', async () => {
  const root = await tempDir();
  const dataDir = await tempDir();
  await put(
    root,
    'one.wav',
    wav(1, { title: 'Zeta', artist: 'Ana', album: 'Dos' }),
  );
  await put(
    root,
    'two.wav',
    wav(1, { title: 'Alfa', artist: 'Beto', album: 'Uno' }),
  );
  await put(
    root,
    'three.wav',
    wav(1, { title: 'Medio', artist: 'Celia', album: 'Dos' }),
  );
  const service = new LocalMusicService({
    dataDir,
    workerPath: 'unused',
    choose: () => Promise.resolve(root),
    notify: () => {},
    workerFactory: (_file, input) => {
      const worker = new EventEmitter() as Worker;
      worker.terminate = () => Promise.resolve(0);
      setImmediate(() => {
        scanFolders(input.roots, { previous: input.previous }).then((index) =>
          worker.emit('message', { type: 'done', index }),
        );
      });
      return worker;
    },
  });
  try {
    await service.start();
    await service.chooseFolder();
    await expect.poll(() => service.state().scanning).toBe(false);
    expect(
      service
        .page({ order: 'title', offset: 1, limit: 1 })
        .tracks.map((track) => track.title),
    ).toEqual(['Medio']);
    expect(
      service
        .page({ order: 'artist', limit: 3 })
        .tracks.map((track) => track.artist),
    ).toEqual(['Ana', 'Beto', 'Celia']);
    expect(
      service
        .page({ order: 'album', limit: 3 })
        .tracks.map((track) => track.album),
    ).toEqual(['Dos', 'Dos', 'Uno']);
    const results = service.page({ search: 'BETO' });
    expect(results.total).toBe(1);
    expect(results.tracks[0].title).toBe('Alfa');
    expect(JSON.stringify(results)).not.toContain(root);
  } finally {
    await service.stop();
  }
});

test('a stalled disk check does not block plugin startup', async () => {
  const root = await tempDir();
  const dataDir = await tempDir();
  await writeFile(
    path.join(dataDir, 'local-music-folders.json'),
    JSON.stringify({
      version: 1,
      folders: [{ id: 'abcdefghijklmnop', path: root }],
    }),
  );
  let finish!: (available: boolean) => void;
  const availability = new Promise<boolean>((resolve) => {
    finish = resolve;
  });
  const service = new LocalMusicService({
    dataDir,
    workerPath: 'unused',
    choose: () => Promise.resolve(undefined),
    notify: () => {},
    folderAvailable: () => availability,
    workerFactory: () => {
      throw new Error('worker should not start before the disk check');
    },
  });
  try {
    const returned = await Promise.race([
      service.start().then(() => true),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 500)),
    ]);
    expect(returned).toBe(true);
    expect(service.state().scanning).toBe(true);
    await service.stop();
  } finally {
    finish(false);
    await service.stop();
  }
});

test('without folders there is no scan and no timer, even if saving fails', async () => {
  const root = await tempDir();
  const dataDir = await tempDir();
  await put(root, 'song.wav', wav());
  let scans = 0;
  let terminated = 0;
  const service = new LocalMusicService({
    dataDir,
    workerPath: 'unused',
    choose: () => Promise.resolve(root),
    notify: () => {},
    workerFactory: () => {
      scans++;
      const worker = new EventEmitter() as Worker;
      worker.terminate = () => {
        terminated++;
        return Promise.resolve(0);
      };
      return worker;
    },
  });
  const timer = () => (service as unknown as { timer?: unknown }).timer;
  try {
    await service.start();
    service.rescan();
    await service.checkAvailability();
    expect(timer()).toBeUndefined();
    expect(scans).toBe(0);
    const selected = await service.chooseFolder();
    await expect.poll(() => scans).toBe(1);
    expect(timer()).toBeDefined();
    await service.removeFolder(selected.folders[0].id);
    expect(timer()).toBeUndefined();
    expect(terminated).toBe(1);
    expect(service.state()).toMatchObject({ folders: [], scanning: false });
    await service.chooseFolder();
    await expect.poll(() => scans).toBe(2);
    await service.stop();
    expect(terminated).toBe(2);
  } finally {
    await service.stop();
  }
});

test('a failed index save produces a safe warning and clears after recovery', async () => {
  test.skip(process.getuid?.() === 0, 'root bypasses directory permissions');
  const root = await tempDir();
  const dataDir = await tempDir();
  await put(root, 'song.wav', wav());
  const factory = (
    _file: string,
    input: { roots: string[]; previous: LibraryIndex },
  ): Worker => {
    const worker = new EventEmitter() as Worker;
    worker.terminate = () => Promise.resolve(0);
    setImmediate(() => {
      scanFolders(input.roots, { previous: input.previous }).then((index) =>
        worker.emit('message', { type: 'done', index }),
      );
    });
    return worker;
  };
  const service = new LocalMusicService({
    dataDir,
    workerPath: 'unused',
    choose: () => Promise.resolve(root),
    notify: () => {},
    workerFactory: factory,
  });
  try {
    await service.start();
    await service.chooseFolder();
    await expect.poll(() => service.state().scanning).toBe(false);
    await expect
      .poll(() =>
        access(path.join(dataDir, 'local-music-index.json')).then(
          () => true,
          () => false,
        ),
      )
      .toBe(true);
    await chmod(dataDir, 0o500);
    service.rescan();
    await expect.poll(() => service.state().warning).toBe('scan-failed');
    expect(JSON.stringify(service.state())).not.toContain(dataDir);
    await chmod(dataDir, 0o700);
    service.rescan();
    await expect.poll(() => service.state().warning).toBeNull();
  } finally {
    await chmod(dataDir, 0o700);
    await service.stop();
  }
});

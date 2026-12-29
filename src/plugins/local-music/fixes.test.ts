import { EventEmitter } from 'node:events';
import { chmod, mkdir, rename, rm, unlink } from 'node:fs/promises';
import path from 'node:path';

import { expect, test } from '@playwright/test';

import { scanFolders } from './library';
import { createMediaSessionGuard } from './media-session';
import { LocalMusicService } from './service';
import { put, tempDir, wav } from './test-fixtures';

import type { LibraryIndex } from './types';
import type { Worker } from 'node:worker_threads';

const names = (index: LibraryIndex) =>
  index.entries
    .map((entry) => `${entry.relativePath}:${String(entry.available)}`)
    .sort();

const service = async (folders: string[]) => {
  const queue = [...folders];
  const local = new LocalMusicService({
    dataDir: await tempDir(),
    workerPath: 'unused',
    choose: () => Promise.resolve(queue.shift()),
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
  await local.start();
  const idle = () => expect.poll(() => local.state().scanning).toBe(false);
  return {
    local,
    idle,
    add: async () => {
      await local.chooseFolder();
      await idle();
    },
  };
};

test('1: una subcarpeta ilegible solo conserva lo que cuelga de ella', async () => {
  const root = await tempDir();
  const locked = path.join(root, 'locked');
  await put(root, 'a.wav', wav());
  await put(root, 'locked/in.wav', wav());
  const first = await scanFolders([root]);
  await rename(path.join(root, 'a.wav'), path.join(root, 'b.wav'));
  await chmod(locked, 0o000);
  try {
    const next = await scanFolders([root], { previous: first });
    expect(names(next)).toEqual(['b.wav:true', 'locked/in.wav:false']);
  } finally {
    await chmod(locked, 0o700);
  }
});

test('2: una carpeta sin permiso avisa y conserva el índice', async () => {
  const root = await tempDir();
  await put(root, 'a.wav', wav());
  const { local, idle, add } = await service([root]);
  try {
    await add();
    await chmod(root, 0o000);
    local.rescan(true);
    await idle();
    expect(local.state().warning).toBe('folder-unreadable');
    expect(local.page().tracks).toMatchObject([
      { title: 'a', available: false },
    ]);
    await chmod(root, 0o700);
    local.rescan(true);
    await idle();
    expect(local.state().warning).toBeNull();
    expect(local.page().tracks[0].available).toBe(true);
  } finally {
    await chmod(root, 0o700);
    await local.stop();
  }
});

test('3: una raíz vacía de golpe no se purga hasta releer a mano', async () => {
  const root = await tempDir();
  await put(root, 'a.wav', wav());
  const { local, idle, add } = await service([root]);
  try {
    await add();
    const id = local.page().tracks[0].id;
    await unlink(path.join(root, 'a.wav'));
    local.rescan();
    await idle();
    expect(local.page().tracks).toMatchObject([{ id, available: false }]);
    await put(root, 'a.wav', wav());
    local.rescan();
    await idle();
    expect(local.page().tracks).toMatchObject([{ id, available: true }]);
    await rm(root, { recursive: true });
    await mkdir(root);
    local.rescan(true);
    await idle();
    expect(local.page().total).toBe(0);
  } finally {
    await local.stop();
  }
});

class FakeSession {
  handlers: Record<string, unknown> = {};
  value: unknown = null;
  get metadata() {
    return this.value;
  }
  set metadata(value: unknown) {
    this.value = value;
  }
  setActionHandler(action: string, handler: unknown) {
    this.handlers[action] = handler;
  }
}

test('4: activado en caliente no deja en null los controles de YouTube', () => {
  const fallback = () => {};
  const youtube = () => {};
  const own = () => {};
  const late = new FakeSession();
  late.value = { title: 'YouTube' };
  late.handlers = { play: youtube, nexttrack: youtube };
  const guard = createMediaSessionGuard(late as unknown as MediaSession);
  guard.claim({ play: own, nexttrack: own });
  guard.release({ play: fallback, nexttrack: fallback });
  expect(late.handlers).toEqual({ play: fallback, nexttrack: fallback });

  // Instalado a tiempo: lo que YouTube nunca puso sigue sin ponerse.
  const early = new FakeSession();
  const onTime = createMediaSessionGuard(early as unknown as MediaSession);
  (early as unknown as MediaSession).setActionHandler('play', youtube);
  onTime.claim({ play: own, stop: own });
  onTime.release({ play: fallback, stop: fallback });
  expect(early.handlers).toEqual({ play: youtube, stop: null });
});

test('8: carpeta y subcarpeta no duplican, en cualquier orden', async () => {
  const root = await tempDir();
  const sub = path.join(root, 'sub');
  await put(root, 'a.wav', wav());
  await put(root, 'sub/b.wav', wav());
  for (const order of [
    [root, sub],
    [sub, root],
  ]) {
    const { local, add } = await service(order);
    try {
      await add();
      const before = local.page().tracks;
      await add();
      const after = local.page().tracks;
      expect(after.map((track) => track.title)).toEqual(['a', 'b']);
      // Las que ya estaban conservan su id.
      for (const track of before)
        expect(after.map((item) => item.id)).toContain(track.id);
    } finally {
      await local.stop();
    }
  }
});

import { EventEmitter } from 'node:events';

import { expect, test } from '@playwright/test';

import { decodeEntities } from './entities';
import { scanFolders } from './library';
import { LocalMusicService } from './service';
import { put, tempDir, wav } from './test-fixtures';

import type { LibraryIndex, LocalTrack } from './types';
import type { Worker } from 'node:worker_threads';

test('basic HTML entities are decoded exactly once, as plain text', () => {
  expect(decodeEntities('A &amp; B &quot;C&quot; &#39;D&apos; &lt;i&gt;')).toBe(
    'A & B "C" \'D\' <i>',
  );
  expect(decodeEntities('&amp;lt;b&amp;gt;')).toBe('&lt;b&gt;');
  expect(decodeEntities('&nbsp; &copy; &#38; & fin')).toBe(
    '&nbsp; &copy; &#38; & fin',
  );
});

test('file names with entities are shown decoded without changing ids', async () => {
  const folder = await tempDir();
  const dataDir = await tempDir();
  await put(folder, 'Wisin &amp; Yandel - Rakata.wav', wav());
  const batches: LocalTrack[] = [];
  const scanned = await scanFolders([folder], {
    onBatch: (tracks) => batches.push(...tracks),
  });
  expect(batches[0].artist).toBe('Wisin & Yandel');
  // El índice conserva el texto original: nunca se decodifica dos veces.
  expect(scanned.entries[0].artist).toBe('Wisin &amp; Yandel');

  const service = new LocalMusicService({
    dataDir,
    workerPath: 'unused',
    choose: () => Promise.resolve(folder),
    notify: () => {},
    workerFactory: (
      _file,
      input: { roots: string[]; previous: LibraryIndex },
    ) => {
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
    const [first] = service.page({ search: 'wisin & yandel' }).tracks;
    expect(first.artist).toBe('Wisin & Yandel');
    service.rescan();
    await expect.poll(() => service.state().scanning).toBe(false);
    expect(service.page().tracks).toEqual([first]);
  } finally {
    await service.stop();
  }
});

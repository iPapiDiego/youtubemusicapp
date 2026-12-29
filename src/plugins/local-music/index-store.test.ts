import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { expect, test } from '@playwright/test';

import { load, tempDir } from './test-fixtures';

import type { IndexStoreModule, LibraryIndex } from './types';

const store = () => load<IndexStoreModule>('index-store');

const makeIndex = (count: number, title = 'Canción'): LibraryIndex => ({
  version: 1,
  entries: Array.from({ length: count }, (_, i) => ({
    id: `identificador-${String(i).padStart(8, '0')}`,
    title,
    artist: '',
    album: '',
    duration: 1,
    format: 'wav',
    available: true,
    root: '/musica',
    relativePath: `${i}.wav`,
    size: 46,
    mtimeMs: 1_577_836_800_000,
  })),
});

test.describe('índice en disco', () => {
  test('guarda y lee lo mismo, sin dejar temporales', async () => {
    const { saveIndex, loadIndex } = await store();
    const dir = await tempDir();
    const file = path.join(dir, 'indice.json');

    await saveIndex(file, makeIndex(3));
    await saveIndex(file, makeIndex(2, 'Otra'));

    expect(await loadIndex(file)).toEqual(makeIndex(2, 'Otra'));
    expect(JSON.parse(await readFile(file, 'utf8'))).toBeTruthy();
    expect(await readdir(dir)).toEqual(['indice.json']);
  });

  test('sin archivo devuelve undefined', async () => {
    const { loadIndex } = await store();

    expect(
      await loadIndex(path.join(await tempDir(), 'no.json')),
    ).toBeUndefined();
  });

  test('corrupto o con otra forma se rehace', async () => {
    const { saveIndex, loadIndex } = await store();
    const file = path.join(await tempDir(), 'indice.json');

    for (const bad of [
      '',
      '{"version":1,"entries":[',
      'null',
      '{"version":99,"entries":[]}',
      '{"version":1,"entries":{}}',
      '{"version":1,"entries":[{"id":1}]}',
    ]) {
      await writeFile(file, bad);
      expect(await loadIndex(file), bad).toBeUndefined();
    }

    await saveIndex(file, makeIndex(1));
    expect(await loadIndex(file)).toEqual(makeIndex(1));
  });

  test('la escritura es atómica: nunca se lee a medias', async () => {
    const { saveIndex, loadIndex } = await store();
    const file = path.join(await tempDir(), 'indice.json');
    await saveIndex(file, makeIndex(5000));
    let writing = true;
    const writer = (async () => {
      try {
        for (let i = 0; i < 20; i++) {
          await saveIndex(file, makeIndex(i % 2 ? 5000 : 4000));
        }
      } finally {
        writing = false;
      }
    })();

    while (writing) {
      const index = await loadIndex(file);
      expect([4000, 5000]).toContain(index?.entries.length);
    }
    await writer;
  });
});

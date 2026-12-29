import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import { expect, test } from '@playwright/test';

import { load, tempDir } from './test-fixtures';
import type { LibraryModule } from './types';

test('F1 y F6: escanea formatos adicionales sin modificar originales', async () => {
  const ffmpeg = process.env.LOCAL_MUSIC_TEST_FFMPEG;
  test.skip(!ffmpeg, 'Definir LOCAL_MUSIC_TEST_FFMPEG para generar muestras locales');
  const root = await tempDir();
  const formats = [
    ['wma', 'wmav2'],
    ['aif', 'pcm_s16be'],
    ['aiff', 'pcm_s16be'],
    ['aifc', 'pcm_s16be'],
    ['m4a', 'alac'],
  ];
  for (const [extension, codec] of formats) {
    execFileSync(ffmpeg!, [
      '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i',
      'sine=frequency=440:duration=1', '-c:a', codec, path.join(root, `sample.${extension}`),
    ]);
  }
  const snapshot = async () => Promise.all(formats.map(async ([extension]) => {
    const file = path.join(root, `sample.${extension}`);
    return { hash: createHash('sha256').update(await readFile(file)).digest('hex'), mtime: (await stat(file)).mtimeMs };
  }));
  const before = await snapshot();
  const index = await (await load<LibraryModule>('library')).scanFolders([root]);
  expect(index.entries.map((entry) => entry.relativePath).sort()).toEqual(
    formats.map(([extension]) => `sample.${extension}`).sort(),
  );
  expect(index.entries.every((entry) => entry.available)).toBe(true);
  expect(await snapshot()).toEqual(before);
});

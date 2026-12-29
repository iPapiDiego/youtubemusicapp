import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import { expect, test } from '@playwright/test';

import { canEncode, silentApe } from './formats-fixtures';
import { load, m4a, put, tempDir } from './test-fixtures';

import type { LibraryModule } from './types';

test('F1 y F6: escanea formatos adicionales sin modificar originales', async () => {
  const ffmpeg = process.env.LOCAL_MUSIC_TEST_FFMPEG;
  test.skip(
    !canEncode(ffmpeg),
    'LOCAL_MUSIC_TEST_FFMPEG debe poder generar muestras locales',
  );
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
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=1',
      '-c:a',
      codec,
      path.join(root, `sample.${extension}`),
    ]);
  }
  const snapshot = async () =>
    Promise.all(
      formats.map(async ([extension]) => {
        const file = path.join(root, `sample.${extension}`);
        return {
          hash: createHash('sha256')
            .update(await readFile(file))
            .digest('hex'),
          mtime: (await stat(file)).mtimeMs,
        };
      }),
    );
  const before = await snapshot();
  const index = await (
    await load<LibraryModule>('library')
  ).scanFolders([root]);
  expect(index.entries.map((entry) => entry.relativePath).sort()).toEqual(
    formats.map(([extension]) => `sample.${extension}`).sort(),
  );
  expect(index.entries.every((entry) => entry.available)).toBe(true);
  expect(await snapshot()).toEqual(before);
});

test('F1: el formato sale del contenido (APE, AAC frente a ALAC)', async () => {
  const root = await tempDir();
  await put(root, 'a.ape', silentApe(2));
  await put(root, 'aac.m4a', m4a());
  const index = await (
    await load<LibraryModule>('library')
  ).scanFolders([root]);
  expect(
    index.entries
      .map((e) => `${e.relativePath}:${e.format}:${e.available}`)
      .sort(),
  ).toEqual(['a.ape:ape:true', 'aac.m4a:m4a:true']);
  expect(index.entries.find((e) => e.format === 'ape')?.duration).toBeCloseTo(
    2,
  );
});

test('F1: ALAC y WMA con otra extensión se reconocen', async () => {
  const ffmpeg = process.env.LOCAL_MUSIC_TEST_FFMPEG;
  test.skip(
    !canEncode(ffmpeg),
    'LOCAL_MUSIC_TEST_FFMPEG debe poder generar muestras locales',
  );
  const root = await tempDir();
  for (const [name, codec, container] of [
    ['alac.m4a', 'alac', 'ipod'],
    ['wma.mp3', 'wmav2', 'asf'],
  ])
    execFileSync(ffmpeg!, [
      ...['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i'],
      ...['sine=frequency=440:duration=1', '-c:a', codec, '-f', container],
      path.join(root, name),
    ]);
  const index = await (
    await load<LibraryModule>('library')
  ).scanFolders([root]);
  expect(
    index.entries.map((e) => `${e.relativePath}:${e.format}`).sort(),
  ).toEqual(['alac.m4a:alac', 'wma.mp3:wma']);
});

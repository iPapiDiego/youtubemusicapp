import { symlink } from 'node:fs/promises';
import path from 'node:path';

import { expect, test } from '@playwright/test';

import { MAX_COVER_BYTES, readCover } from './cover';
import { mp3, put, tempDir } from './test-fixtures';

const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
const jpeg = Buffer.from([255, 216, 255, 224, 1, 2]);

test('falls back to a folder image, in the order cover, folder, front, album', async () => {
  const root = await tempDir();
  const song = await put(root, 'song.mp3', mp3());
  await put(root, 'Album.png', png);
  await put(root, 'notes.png', png);
  expect(await readCover({ root, path: song })).toMatchObject({
    mime: 'image/png',
  });
  await put(root, 'Folder.JPG', jpeg);
  expect(await readCover({ root, path: song })).toMatchObject({
    mime: 'image/jpeg',
  });
});

test('ignores forged, oversized and unrelated folder images', async () => {
  const root = await tempDir();
  const song = await put(root, 'song.mp3', mp3());
  await put(root, 'cover.png', Buffer.from('<svg/>'));
  await put(
    root,
    'folder.png',
    Buffer.concat([png, Buffer.alloc(MAX_COVER_BYTES)]),
  );
  await put(root, 'photo.png', png);
  expect(await readCover({ root, path: song })).toBeUndefined();
});

test('never follows a link out of the authorised folder', async () => {
  const outside = await tempDir();
  const secret = await put(outside, 'secret.png', png);
  const root = await tempDir();
  const song = await put(root, 'song.mp3', mp3());
  await symlink(secret, path.join(root, 'cover.png'));
  expect(await readCover({ root, path: song })).toBeUndefined();
});

test('does not look around a song that cannot be opened', async () => {
  const root = await tempDir();
  await put(root, 'cover.png', png);
  expect(
    await readCover({ root, path: path.join(root, 'missing.mp3') }),
  ).toBeUndefined();
});

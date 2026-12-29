import { rename, symlink } from 'node:fs/promises';
import path from 'node:path';

import { expect, test } from '@playwright/test';

import { scanFolders } from './library';
import { createMediaHandler } from './media-protocol';
import { put, tempDir } from './test-fixtures';

test('replacing the authorized root with a symbolic link does not expose another folder', async () => {
  const parent = await tempDir();
  const root = path.join(parent, 'authorized');
  const outside = await tempDir();
  await put(root, 'song.mp3', 'authorized');
  await put(outside, 'song.mp3', 'private');
  await put(outside, 'secret.wav', 'private');
  const previous = await scanFolders([root]);
  const handle = createMediaHandler({
    resolve: () => Promise.resolve({ root, path: path.join(root, 'song.mp3') }),
  });
  await rename(root, `${root}-old`);
  await symlink(outside, root);
  const response = await handle(
    new Request('glassy-local://track/abcdefghijklmnop'),
  );
  expect(response.status).toBe(404);
  expect(await response.text()).not.toContain('private');
  const index = await scanFolders([root], { previous });
  expect(index.entries.map((entry) => entry.title)).toEqual(['song']);
  expect(index.entries[0].available).toBe(false);
});

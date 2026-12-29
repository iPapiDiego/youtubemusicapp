import { expect, test } from '@playwright/test';

import { scanFolders } from './library';
import { put, tempDir } from './test-fixtures';

test('a corrupt unchanged file stays unavailable on later scans', async () => {
  const root = await tempDir();
  await put(root, 'broken.flac', 'fLaC\u0000\u00ff\u00ff\u00ff');
  const first = await scanFolders([root]);
  expect(first.entries[0].available).toBe(false);
  const again = await scanFolders([root], { previous: first });
  expect(again.entries[0]).toMatchObject({
    id: first.entries[0].id,
    available: false,
  });
});

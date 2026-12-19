import path from 'node:path';

import { expect, test } from '@playwright/test';

import {
  LEGACY_USER_DATA_DIR_NAME,
  resolveUserDataPath,
} from './user-data-path';

test('keeps the legacy Glassy Music userData directory', () => {
  expect(LEGACY_USER_DATA_DIR_NAME).toBe('Glassy Music');
  expect(resolveUserDataPath('/app-data', [])).toBe(
    path.join('/app-data', 'Glassy Music'),
  );
  expect(resolveUserDataPath('/app-data', ['electron', '/app'])).toBe(
    path.join('/app-data', 'Glassy Music'),
  );
});

test('respects an explicit --user-data-dir', () => {
  expect(
    resolveUserDataPath('/app-data', ['electron', '--user-data-dir=/tmp/p']),
  ).toBeNull();
  expect(
    resolveUserDataPath('/app-data', ['electron', '--user-data-dir', '/tmp/p']),
  ).toBeNull();
  expect(
    resolveUserDataPath('/app-data', ['electron', '--user-data-dir-extra']),
  ).toBe(path.join('/app-data', 'Glassy Music'));
});

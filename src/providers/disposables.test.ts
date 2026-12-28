import { expect, test } from '@playwright/test';

import { createDisposables } from './disposables';

test('dispose deshace cada registro una sola vez', () => {
  const callbacks = new Set<string>();
  const disposables = createDisposables();
  const start = () => {
    callbacks.add('song');
    disposables.add(() => callbacks.delete('song'));
  };
  let runs = 0;
  disposables.add(() => runs++);

  start();
  disposables.dispose();
  disposables.dispose();

  expect(callbacks.size).toBe(0);
  expect(runs).toBe(1);
  start();
  expect(callbacks.size).toBe(1);
});

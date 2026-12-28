import { expect, test } from '@playwright/test';

import { shouldShowLoadError } from './load-error';

const ytm = 'https://music.youtube.com/';

test('el fallo del frame principal muestra la pantalla de error', () => {
  expect(shouldShowLoadError(-105, ytm, true)).toBe(true);
});

test('el fallo de un iframe no sustituye la ventana', () => {
  expect(shouldShowLoadError(-105, 'https://accounts.example.com/', false)).toBe(
    false,
  );
});

test('se ignoran el -3 y doubleclick.net', () => {
  expect(shouldShowLoadError(-3, ytm, true)).toBe(false);
  expect(
    shouldShowLoadError(-105, 'https://ad.doubleclick.net/x', true),
  ).toBe(false);
});

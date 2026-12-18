import { expect, test } from '@playwright/test';

import { classifyWindowOpen, isAllowedMainNavigation } from './policy';

const lyrics = 'effdbpeggelllpfkjppbokhmmiinhlmg';
const shaders = 'abcdefghijklmnopabcdefghijklmnop';
const ownExtensions = new Set([shaders]);

test('own Better Lyrics and loaded shaders pages remain internal', () => {
  for (const page of [
    `chrome-extension://${lyrics}/pages/unison.html`,
    `chrome-extension://${lyrics}/pages/unison.html?source=lyrics#report`,
    `chrome-extension://${shaders}/popup.html`,
  ]) {
    expect(classifyWindowOpen(page, '_blank', ownExtensions), page).toBe('allow-internal');
    expect(isAllowedMainNavigation(page, ownExtensions), page).toBe(true);
  }
});

test('foreign extensions and Chromium settings cannot be opened internally', () => {
  for (const page of [
    'chrome-extension://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/pages/unison.html',
    `chrome-extension://${lyrics}.evil.example/pages/unison.html`,
    `chrome-extension://user@${lyrics}/pages/unison.html`,
    'chrome://settings',
  ]) {
    expect(classifyWindowOpen(page, '_blank', ownExtensions), page).toBe('deny');
    expect(isAllowedMainNavigation(page, ownExtensions), page).toBe(false);
  }
  expect(classifyWindowOpen(`chrome-extension://${shaders}/popup.html`, '_blank')).toBe('deny');
});

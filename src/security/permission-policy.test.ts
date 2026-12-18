import { expect, test } from '@playwright/test';

import { decidePermission } from './policy';

test('YouTube Music can request access to DRM-protected media', () => {
  expect(
    decidePermission('mediaKeySystem', 'https://music.youtube.com/watch?v=abc'),
  ).toBe(true);
});

test('DRM permission is restricted to the HTTPS YouTube Music origin', () => {
  for (const url of [
    'https://evil.com/',
    'https://music.youtube.com.evil.com/',
    'http://music.youtube.com/',
    'https://www.youtube.com/',
    'https://accounts.google.com/',
  ]) {
    expect(decidePermission('mediaKeySystem', url), url).toBe(false);
  }
});

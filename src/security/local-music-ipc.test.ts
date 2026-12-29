import { expect, test } from '@playwright/test';

import { validLocalMusicInvoke } from './local-music-ipc';
import { isAllowedRendererChannel } from './policy';

import {
  LOCAL_CHOOSE,
  LOCAL_PAGE,
  LOCAL_REMOVE,
  LOCAL_SCAN,
  LOCAL_STATE,
} from '../plugins/local-music/channels';

test('local music channels admit only their exact operations and arguments', () => {
  for (const channel of [
    LOCAL_CHOOSE,
    LOCAL_REMOVE,
    LOCAL_SCAN,
    LOCAL_PAGE,
    LOCAL_STATE,
  ]) {
    expect(isAllowedRendererChannel(channel, 'invoke')).toBe(true);
    expect(isAllowedRendererChannel(channel, 'send')).toBe(false);
  }
  for (const channel of [LOCAL_CHOOSE, LOCAL_SCAN, LOCAL_STATE]) {
    expect(validLocalMusicInvoke(channel, [])).toBe(true);
    expect(validLocalMusicInvoke(channel, ['/private/music'])).toBe(false);
  }
  expect(validLocalMusicInvoke(LOCAL_REMOVE, ['abcdefghijklmnop'])).toBe(true);
  for (const input of [
    '/private/music',
    '../x',
    'short',
    9,
    { path: '/private/music' },
  ])
    expect(validLocalMusicInvoke(LOCAL_REMOVE, [input])).toBe(false);
  expect(
    validLocalMusicInvoke(LOCAL_PAGE, [
      { search: 'abc', order: 'artist', limit: 200, offset: 0 },
    ]),
  ).toBe(true);
  for (const input of [
    { path: '/private/music' },
    { limit: 201 },
    { offset: -1 },
    { order: 'path' },
    { search: 'x'.repeat(201) },
    null,
    [],
  ])
    expect(validLocalMusicInvoke(LOCAL_PAGE, [input])).toBe(false);
});

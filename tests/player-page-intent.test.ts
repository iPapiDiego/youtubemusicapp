import { test, expect } from '@playwright/test';
import { Window } from 'happy-dom';
import {
  isPlayerPageIntent,
  setupPlayerPageIntent,
} from '../src/providers/player-page-intent';

test('expansion intent excludes playback and volume controls', () => {
  const w = new Window();
  w.document.body.innerHTML = `<ytmusic-player-bar><div id="surface"><span id="title">Song</span></div><button id="next"><span id="icon">Next</span></button><div role="slider" id="volume"></div><button class="toggle-player-page-button" id="toggle"></button></ytmusic-player-bar><a id="result">Video</a>`;
  const get = (id: string) =>
    w.document.getElementById(id)! as unknown as Element;
  expect(isPlayerPageIntent(get('title'))).toBe(true);
  expect(isPlayerPageIntent(get('toggle'))).toBe(true);
  expect(isPlayerPageIntent(get('icon'))).toBe(false);
  expect(isPlayerPageIntent(get('volume'))).toBe(false);
  expect(isPlayerPageIntent(get('result'))).toBe(false);
});

test('automatic opening is reversed but explicit expansion stays open', async () => {
  const w = new Window({ url: 'https://music.youtube.com/search' });
  const keys = [
    'document',
    'window',
    'location',
    'Element',
    'MutationObserver',
    'requestAnimationFrame',
    'cancelAnimationFrame',
  ] as const;
  const previous = new Map(
    keys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  );
  for (const key of keys)
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value:
        key === 'requestAnimationFrame' || key === 'cancelAnimationFrame'
          ? w[key].bind(w)
          : w[key],
    });
  try {
    w.document.body.innerHTML =
      '<ytmusic-app-layout player-ui-state="PLAYER_PAGE_OPEN" player-page-open></ytmusic-app-layout><ytmusic-player-bar><button class="toggle-player-page-button"></button></ytmusic-player-bar>';
    const layout = w.document.querySelector('ytmusic-app-layout')!;
    const toggle = w.document.querySelector<HTMLButtonElement>(
      '.toggle-player-page-button',
    )!;
    toggle.addEventListener('click', () => {
      const opening =
        layout.getAttribute('player-ui-state') !== 'PLAYER_PAGE_OPEN';
      layout.setAttribute(
        'player-ui-state',
        opening ? 'PLAYER_PAGE_OPEN' : 'MINIPLAYER',
      );
      layout.toggleAttribute('player-page-open', opening);
    });
    setupPlayerPageIntent();
    await w.happyDOM.waitUntilComplete();
    expect(layout.getAttribute('player-ui-state')).toBe('PLAYER_PAGE_OPEN');
    toggle.click();
    await w.happyDOM.waitUntilComplete();
    expect(layout.getAttribute('player-ui-state')).toBe('MINIPLAYER');
    layout.setAttribute('player-ui-state', 'PLAYER_PAGE_OPEN');
    layout.setAttribute('player-page-open', '');
    await w.happyDOM.waitUntilComplete();
    expect(layout.getAttribute('player-ui-state')).toBe('MINIPLAYER');
    toggle.click();
    await w.happyDOM.waitUntilComplete();
    expect(layout.getAttribute('player-ui-state')).toBe('PLAYER_PAGE_OPEN');
    toggle.click();
    await w.happyDOM.waitUntilComplete();
    layout.setAttribute('player-ui-state', 'PLAYER_PAGE_OPEN');
    layout.setAttribute('player-page-open', '');
    await w.happyDOM.waitUntilComplete();
    expect(layout.getAttribute('player-ui-state')).toBe('MINIPLAYER');
    w.document.body.dispatchEvent(
      new w.KeyboardEvent('keydown', { key: 'q', bubbles: true }),
    );
    layout.setAttribute('player-ui-state', 'PLAYER_PAGE_OPEN');
    layout.setAttribute('player-page-open', '');
    await w.happyDOM.waitUntilComplete();
    expect(layout.getAttribute('player-ui-state')).toBe('PLAYER_PAGE_OPEN');
  } finally {
    for (const key of keys) {
      const descriptor = previous.get(key);
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    w.happyDOM.abort();
  }
});

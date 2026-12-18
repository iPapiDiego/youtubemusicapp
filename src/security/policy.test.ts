import { expect, test } from '@playwright/test';

import {
  classifyWindowOpen,
  decidePermission,
  generateApiSecret,
  isAllowedMainNavigation,
  isAllowedMprisUri,
  isAllowedRendererChannel,
  isTrustedIpcSenderUrl,
} from './policy';

const ytm = 'https://music.youtube.com/';

test('C1: about:blank with the blyrics-pip frame is allowed as PiP', () => {
  expect(classifyWindowOpen('about:blank', 'blyrics-pip')).toBe('allow-pip');
});

test('C2: window.open to trusted https hosts stays internal', () => {
  for (const url of [
    'https://music.youtube.com/',
    'https://music.youtube.com/watch?v=abc',
    'https://youtube.com/',
    'https://www.youtube.com/',
    'https://accounts.google.com/ServiceLogin',
    'https://consent.youtube.com/m?continue=https%3A%2F%2Fmusic.youtube.com',
    'https://google.com/',
    'https://www.google.com/',
  ]) {
    expect(classifyWindowOpen(url, 'popup'), url).toBe('allow-internal');
  }
});

test('C2: window.open to other http(s) URLs opens externally', () => {
  for (const url of [
    'https://evil.com/',
    'http://music.youtube.com/',
    'https://music.youtube.com.evil.com/',
    'https://youtube.com.evil.com/',
    'http://example.com/path',
  ]) {
    expect(classifyWindowOpen(url, 'popup'), url).toBe('external');
  }
});

test('C2: window.open to dangerous, local or invalid URLs is denied', () => {
  for (const url of [
    'file:///etc/passwd',
    'javascript:alert(1)',
    'data:text/html,x',
    'chrome://settings',
    'not a url',
    '',
  ]) {
    expect(classifyWindowOpen(url, 'popup'), url).toBe('deny');
  }
});

test('C3: main navigation allows only trusted https YouTube/Google hosts', () => {
  for (const url of [
    'https://music.youtube.com/',
    'https://music.youtube.com/watch?v=abc',
    'https://youtube.com/',
    'https://www.youtube.com/',
    'https://accounts.google.com/',
    'https://consent.youtube.com/',
    'https://google.com/',
    'https://www.google.com/',
  ]) {
    expect(isAllowedMainNavigation(url), url).toBe(true);
  }
});

test('C3: main navigation rejects insecure, lookalike, non-web and invalid URLs', () => {
  for (const url of [
    'http://music.youtube.com/',
    'https://music.youtube.com.evil.com/',
    'https://music.youtube.com@evil.com/',
    'https://evil.com/',
    'https://evil-youtube.com/',
    'https://youtube.com.evil.com/',
    'http://youtube.com/',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'data:text/html,x',
    'chrome://settings',
    'not a url',
    '',
  ]) {
    expect(isAllowedMainNavigation(url), url).toBe(false);
  }
});

test('C4: IPC sender trust accepts YouTube Music over https', () => {
  for (const url of [
    'https://music.youtube.com/',
    'https://music.youtube.com/watch?v=abc&list=xyz',
  ]) {
    expect(isTrustedIpcSenderUrl(url), url).toBe(true);
  }
});

test('C4: IPC sender trust rejects other origins, lookalikes and invalid URLs', () => {
  for (const url of [
    'https://evil.com/',
    'https://music.youtube.com.evil.com/',
    'https://music.youtube.com@evil.com/',
    'http://music.youtube.com/',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'not a url',
    '',
  ]) {
    expect(isTrustedIpcSenderUrl(url), url).toBe(false);
  }
});

test('C5: renderer channels used today are allowed and invented channels are not', () => {
  // Channels invoked/listened to by the renderer or preload, verified in src/.
  expect(isAllowedRendererChannel('peard:set-config')).toBe(true);
  expect(isAllowedRendererChannel('peard:get-config')).toBe(true);
  expect(isAllowedRendererChannel('peard:player-api-loaded')).toBe(true);
  expect(isAllowedRendererChannel('peard:previous-video')).toBe(true);

  expect(isAllowedRendererChannel('evil:channel')).toBe(false);
  expect(isAllowedRendererChannel('')).toBe(false);
});

test('C7: trusted YouTube Music gets the minimal permissions it needs', () => {
  expect(decidePermission('fullscreen', ytm)).toBe(true);
  expect(decidePermission('clipboard-sanitized-write', ytm)).toBe(true);
});

test('C7: dangerous permissions are denied to trusted YouTube Music', () => {
  for (const permission of [
    'geolocation',
    'midi',
    'hid',
    'serial',
    'usb',
    'notifications',
  ]) {
    expect(decidePermission(permission, ytm), permission).toBe(false);
  }
});

test('C7: untrusted origins are denied every permission', () => {
  for (const origin of [
    'https://evil.com/',
    'https://music.youtube.com.evil.com/',
    'http://music.youtube.com/',
  ]) {
    for (const permission of [
      'fullscreen',
      'clipboard-sanitized-write',
      'speaker-selection',
      'media',
      'geolocation',
      'notifications',
    ]) {
      expect(
        decidePermission(permission, origin),
        `${permission} @ ${origin}`,
      ).toBe(false);
    }
  }
});

test('C8: MPRIS OpenUri accepts only YouTube Music over https', () => {
  for (const uri of [
    'https://music.youtube.com/',
    'https://music.youtube.com/watch?v=abc',
  ]) {
    expect(isAllowedMprisUri(uri), uri).toBe(true);
  }
  for (const uri of [
    'http://music.youtube.com/',
    'https://music.youtube.com.evil.com/',
    'https://music.youtube.com@evil.com/',
    'https://www.youtube.com/watch?v=abc',
    'https://evil.com/',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'data:text/html,x',
    'not a url',
    '',
  ]) {
    expect(isAllowedMprisUri(uri), uri).toBe(false);
  }
});

test('C9: generated API secrets are hex, at least 64 chars and distinct', () => {
  const first = generateApiSecret();
  const second = generateApiSecret();

  expect(first).toMatch(/^[0-9a-f]+$/);
  expect(second).toMatch(/^[0-9a-f]+$/);
  expect(first.length).toBeGreaterThanOrEqual(64);
  expect(second.length).toBeGreaterThanOrEqual(64);
  expect(first).not.toBe(second);
});

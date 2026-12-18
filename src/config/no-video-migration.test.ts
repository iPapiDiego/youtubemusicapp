import { expect, test } from '@playwright/test';

import { applyNoVideoMigration } from './no-video-migration';

function fakeStore(initial: Record<string, unknown>) {
  const data: Record<string, unknown> = structuredCloneSafe(initial);
  const read = (key: string): unknown =>
    key.split('.').reduce<unknown>(
      (value, part) =>
        value && typeof value === 'object'
          ? (value as Record<string, unknown>)[part]
          : undefined,
      data,
    );
  return {
    get: read,
    set(key: string, value: unknown) {
      const parts = key.split('.');
      let target = data;
      for (const part of parts.slice(0, -1)) {
        target[part] ??= {};
        target = target[part] as Record<string, unknown>;
      }
      target[parts.at(-1)!] = value;
    },
  };
}

function structuredCloneSafe<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

test('enables no-video mode on an existing profile and keeps other options', () => {
  const store = fakeStore({
    plugins: {
      'video-toggle': {
        enabled: false,
        hideVideo: false,
        mode: 'native',
        forceHide: true,
        align: 'right',
      },
      'other-plugin': { enabled: true },
    },
  });

  expect(applyNoVideoMigration(store)).toBe(true);
  expect(store.get('plugins.video-toggle')).toEqual({
    enabled: true,
    hideVideo: true,
    mode: 'custom',
    forceHide: false,
    align: 'right',
    noVideo: true,
    noVideoMigrated: true,
  });
  expect(store.get('plugins.other-plugin')).toEqual({ enabled: true });
});

test('creates the plugin config when the profile never had one', () => {
  const store = fakeStore({ plugins: {} });
  expect(applyNoVideoMigration(store)).toBe(true);
  expect(store.get('plugins.video-toggle.noVideo')).toBe(true);
  expect(store.get('plugins.video-toggle.enabled')).toBe(true);
});

test('runs only once so the user can turn the mode off', () => {
  const store = fakeStore({ plugins: {} });
  applyNoVideoMigration(store);
  store.set('plugins.video-toggle', {
    ...(store.get('plugins.video-toggle') as object),
    noVideo: false,
    enabled: false,
  });

  expect(applyNoVideoMigration(store)).toBe(false);
  expect(store.get('plugins.video-toggle.noVideo')).toBe(false);
  expect(store.get('plugins.video-toggle.enabled')).toBe(false);
});

test('leaves the legacy array format to the older migration', () => {
  const store = fakeStore({ plugins: ['adblocker'] });
  expect(applyNoVideoMigration(store)).toBe(false);
  expect(store.get('plugins')).toEqual(['adblocker']);
});

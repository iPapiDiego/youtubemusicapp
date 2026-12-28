import { expect, test } from '@playwright/test';

import { applyDownloaderRemovalMigration } from './downloader-removal-migration';

function fakeStore(initial: Record<string, unknown>) {
  const data = JSON.parse(JSON.stringify(initial)) as Record<string, unknown>;
  const parent = (key: string) => {
    const parts = key.split('.');
    let target: Record<string, unknown> | undefined = data;
    for (const part of parts.slice(0, -1)) {
      target = target?.[part] as Record<string, unknown> | undefined;
    }
    return { target, last: parts.at(-1)! };
  };
  return {
    data,
    get(key: string) {
      const { target, last } = parent(key);
      return target?.[last];
    },
    delete(key: string) {
      const { target, last } = parent(key);
      if (target) delete target[last];
    },
  };
}

const others = {
  'video-toggle': { enabled: true, noVideo: true },
  'crossfade': { enabled: true, type: 2 },
};

const downloaderConfigs = {
  'formato nuevo': {
    enabled: true,
    downloadFolder: '/tmp/musica',
    selectedPreset: 'Custom',
    customPresetSetting: { extension: 'mp3', ffmpegArgs: ['-b:a', '256k'] },
  },
  'formato viejo': { enabled: true, preset: 'opus', ffmpegArgs: [] },
};

for (const [name, downloader] of Object.entries(downloaderConfigs)) {
  test(`borra plugins.downloader (${name}) sin tocar el resto`, () => {
    const store = fakeStore({
      plugins: { downloader, ...others },
      options: { tray: true },
    });

    expect(applyDownloaderRemovalMigration(store)).toBe(true);
    expect(store.data).toEqual({ plugins: others, options: { tray: true } });
  });
}

test('no hace nada en un perfil sin descargador', () => {
  const store = fakeStore({ plugins: others });
  expect(applyDownloaderRemovalMigration(store)).toBe(false);
  expect(store.data).toEqual({ plugins: others });
});

test('deja el formato de lista antiguo a la migración 1.7.0', () => {
  const store = fakeStore({ plugins: ['downloader'] });
  expect(applyDownloaderRemovalMigration(store)).toBe(false);
  expect(store.data).toEqual({ plugins: ['downloader'] });
});

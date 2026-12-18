import { expect, test } from '@playwright/test';

import { isAllowedRendererChannel } from './policy';

import {
  i18nImporter,
  RENDERER_I18N_CHANNEL,
} from '../../vite-plugins/i18n-importer.mjs';

test('I1: the renderer can only invoke the i18n resource channel', () => {
  expect(RENDERER_I18N_CHANNEL).toBe('peard:i18n-resource');
  expect(isAllowedRendererChannel(RENDERER_I18N_CHANNEL, 'invoke')).toBe(true);
  expect(isAllowedRendererChannel(RENDERER_I18N_CHANNEL, 'send')).toBe(false);
  expect(isAllowedRendererChannel(RENDERER_I18N_CHANNEL, 'receive')).toBe(
    false,
  );
});

test('I2: the renderer i18n module has no locales and asks main through the bridge', () => {
  const source = i18nImporter('renderer');

  expect(source).toContain(RENDERER_I18N_CHANNEL);
  expect(source).toContain('window.ipcRenderer.invoke');
  // Nothing from src/i18n/resources may be pulled into the classic script.
  expect(source).not.toContain('import(');
  expect(source).not.toContain('resources/');
  expect(source.length).toBeLessThan(2000);
});

test('I3: the main and preload i18n module still loads each locale on demand', () => {
  const source = i18nImporter();

  expect(source).toContain('loadLanguageResource');
  expect(source).toContain('src/i18n/resources/en.json');
  expect(source).toContain('src/i18n/resources/es.json');
});

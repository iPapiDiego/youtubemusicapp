import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test } from '@playwright/test';

import { earlySplashText } from './splash-text';

const splash = (language: string) =>
  (
    JSON.parse(
      readFileSync(
        join(import.meta.dirname, '..', 'i18n', 'resources', `${language}.json`),
        'utf8',
      ),
    ) as { splash: Record<string, string> }
  ).splash;

test('los textos previos a i18n coinciden con en.json y es.json', () => {
  for (const language of ['en', 'es']) {
    const { starting, loadingLanguage } = splash(language);
    expect(earlySplashText(language)).toEqual({ starting, loadingLanguage });
  }
});

test('los demás idiomas caen a inglés', () => {
  expect(earlySplashText('fr')).toEqual(earlySplashText('en'));
  expect(earlySplashText('constructor')).toEqual(earlySplashText('en'));
});

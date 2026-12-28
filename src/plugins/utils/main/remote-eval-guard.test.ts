import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { expect, test } from '@playwright/test';

const src = fileURLToPath(new URL('../../../', import.meta.url));

// Su new Function va dentro del texto que se ejecuta en la ventana oculta.
const allowed = new Set(['plugins/crossfade/po-token.ts']);

const sources = readdirSync(src, { recursive: true, encoding: 'utf8' })
  .map((path) => path.replaceAll('\\', '/'))
  .filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path));

const read = (path: string) =>
  readFileSync(`${src}/${path}`, 'utf8').replaceAll(
    /^\s*(\/\/|\*|\/\*).*$/gm,
    '',
  );

const dynamicCode =
  /(?<![.\w$])(?:Function|eval)\s*\(|\b(?:globalThis|global|window)\.(?:Function|eval)\s*\(/;

test('src no ejecuta código dinámico en el proceso principal', () => {
  const offenders = sources.filter(
    (path) => !allowed.has(path) && dynamicCode.test(read(path)),
  );
  expect(offenders).toEqual([]);
});

test('el descargador no monta un DOM falso en el proceso principal', () => {
  const offenders = sources
    .filter((path) => path.startsWith('plugins/downloader/'))
    .filter((path) =>
      /happy-dom|Object\.assign\(\s*globalThis\b|\bglobalThis(?:\.|\[['"])(?:window|document)(?:['"]\])?\s*=(?!=)/.test(
        read(path),
      ),
    );
  expect(offenders).toEqual([]);
});

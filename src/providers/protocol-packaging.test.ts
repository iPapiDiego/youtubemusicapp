import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { expect, test } from '@playwright/test';

// No hay parser de YAML entre las dependencias directas: se lee como texto.
const config = readFileSync(
  fileURLToPath(new URL('../../electron-builder.yml', import.meta.url)),
  'utf8',
);

/** Líneas sangradas bajo `key:` escrita con esa sangría exacta. */
const block = (source: string, key: string, indent = 0) => {
  const lines = source.split(/\r?\n/);
  const start = lines.findIndex((line) =>
    line.startsWith(`${' '.repeat(indent)}${key}:`),
  );
  if (start === -1) return '';
  const body = [lines[start].slice(lines[start].indexOf(':') + 1)];
  for (const line of lines.slice(start + 1)) {
    const depth = line.length - line.trimStart().length;
    const sibling = depth === indent && !line.trimStart().startsWith('- ');
    if (line.trim() && (depth < indent || sibling)) break;
    body.push(line);
  }
  return body.join('\n');
};

const declaresScheme = (protocols: string) =>
  /\bname:\s*\S/.test(protocols) &&
  /\bschemes:\s*(\[[^\]]*|(\r?\n\s*-\s*["']?[\w.+-]+["']?)*?\r?\n\s*-\s*)["']?youtubemusic\b/.test(
    protocols,
  );

for (const platform of ['mac', 'linux']) {
  test(`electron-builder declara youtubemusic:// en ${platform}`, () => {
    // Las claves de la plataforma mandan sobre las globales.
    const own = block(block(config, platform), 'protocols', 2);
    const protocols = own || block(config, 'protocols');
    expect(declaresScheme(protocols), 'falta protocols con youtubemusic').toBe(
      true,
    );
  });
}

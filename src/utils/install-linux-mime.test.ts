import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test } from '@playwright/test';

const script = readFileSync(
  fileURLToPath(new URL('../../scripts/install-linux.sh', import.meta.url)),
  'utf8',
);
const fn = /^register_url_scheme\(\) \{\n[\s\S]*?\n\}$/m.exec(script)![0];
const scheme = 'x-scheme-handler/youtubemusic';

/** Ejecuta solo register_url_scheme (con /bin/bash: en macOS es la 3.2). */
const register = (desktop: string) => {
  const home = mkdtempSync(join(tmpdir(), 'glassy-mime-'));
  const dir = join(home, '.local/share/applications');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'youtube-music.desktop');
  writeFileSync(file, desktop);
  try {
    for (let run = 0; run < 2; run++) {
      const result = spawnSync(
        '/bin/bash',
        ['-c', `set -euo pipefail\nURL_SCHEME=youtubemusic\nSTAGED_FILE=""\n${fn}\nregister_url_scheme`],
        { env: { HOME: home, PATH: '/usr/bin:/bin' }, encoding: 'utf8' },
      );
      expect(result.stderr).toBe('');
      expect(result.status).toBe(0);
    }
    return readFileSync(file, 'utf8');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
};

const entry = (mime: string) =>
  `[Desktop Entry]\nName=YouTube Music\n${mime}Exec=app %U\n`;

for (const [name, before, after] of [
  ['con punto y coma', 'audio/mpeg;', `audio/mpeg;${scheme};`],
  ['sin punto y coma final', 'audio/mpeg;audio/ogg', `audio/mpeg;audio/ogg;${scheme};`],
  ['vacía', '', `${scheme};`],
  ['que ya lo trae', `audio/mpeg;${scheme};`, `audio/mpeg;${scheme};`],
  ['con un esquema parecido', `${scheme}-beta;`, `${scheme}-beta;${scheme};`],
]) {
  test(`línea MimeType ${name}`, () => {
    expect(register(entry(`MimeType=${before}\n`))).toBe(
      entry(`MimeType=${after}\n`),
    );
  });
}

test('sin línea MimeType la añade', () => {
  expect(register(entry(''))).toBe(
    `[Desktop Entry]\nMimeType=${scheme};\nName=YouTube Music\nExec=app %U\n`,
  );
});

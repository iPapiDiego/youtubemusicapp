import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test } from '@playwright/test';

const script = fileURLToPath(
  new URL('../../scripts/install-linux.sh', import.meta.url),
);

const APPIMAGE = 'YouTube-Music-x86_64.AppImage';
const DEB = 'YouTube-Music-amd64.deb';
const RPM = 'YouTube-Music-x86_64.rpm';
const ASSETS = [APPIMAGE, DEB, RPM];

// El PATH solo lleva estas utilidades reales y los falsos: nada de red ni sudo.
// sha512sum solo en Linux, para que en macOS se pruebe sin él.
const TOOLS = [
  'awk base64 basename bash cat chmod cmp cp cut date dirname env find grep',
  'head id ln mkdir mktemp mv od openssl rm sed shasum sort stat tail tee',
  'touch tr uniq wc xxd',
  process.platform === 'linux' ? 'sha512sum' : '',
]
  .join(' ')
  .split(' ')
  .filter(Boolean);

const logCall = 'printf \'%s %s\\n\' "${0##*/}" "$*" >>"$CALLS"';

const FAKES: Record<string, string> = {
  'uname': 'echo x86_64',
  'curl': `${logCall}
out="" url=""
while [ $# -gt 0 ]; do
  case "$1" in
    http*) url="$1" ;;
    --output) out="$2"; shift ;;
    --*) ;;
    -*o) out="$2"; shift ;;
  esac
  shift
done
case "$url" in
  */releases/latest) src="$SERVE/api.json" ;;
  *) src="$SERVE/\${url##*/}" ;;
esac
[ -f "$src" ] || exit 22
if [ -n "$out" ] && [ "$out" != - ]; then cp "$src" "$out"; else cat "$src"; fi`,
  'sudo': `${logCall}
"$@"`,
  'apt-get': logCall,
  'dnf': logCall,
  'zypper': logCall,
  'xdg-mime': logCall,
  'update-desktop-database': logCall,
  'dpkg': 'exit 1',
  'rpm': 'exit 1',
};

const which = (tool: string) =>
  (process.env.PATH ?? '')
    .split(delimiter)
    .map((dir) => join(dir, tool))
    .find((path) => existsSync(path));

const hash = (data: string) =>
  createHash('sha512').update(data).digest('base64');

const body = (name: string) => `contenido nuevo de ${name}\n`;

/** latest-linux.yml con el formato de electron-updater. */
const manifest = (hashes: Record<string, string>) => {
  const files = Object.entries(hashes).map(
    ([url, sha512]) =>
      `  - url: ${url}\n    sha512: ${sha512}\n    size: ${body(url).length}`,
  );
  return [
    'version: 9.9.9',
    'files:',
    ...files,
    `path: ${APPIMAGE}`,
    `sha512: ${hashes[APPIMAGE] ?? hash('otro')}`,
    "releaseDate: '2026-01-01T00:00:00.000Z'",
    '',
  ].join('\n');
};

const goodHashes = () =>
  Object.fromEntries(ASSETS.map((name) => [name, hash(body(name))]));

const FORMATS = [
  { format: 'AppImage', asset: APPIMAGE, manager: '', args: ['--appimage'] },
  { format: 'deb con apt', asset: DEB, manager: 'apt-get', args: [] },
  { format: 'rpm con dnf', asset: RPM, manager: 'dnf', args: [] },
  { format: 'rpm con zypper', asset: RPM, manager: 'zypper', args: [] },
];

test.describe('install-linux.sh', () => {
  test.skip(process.platform === 'win32', 'necesita bash');

  let root: string;

  test.beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'glassy instalar '));
    for (const dir of ['bin', 'home', 'serve', 'tmp']) {
      mkdirSync(join(root, dir));
    }
  });
  test.afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  const appImage = () =>
    join(root, 'home', 'Applications', 'YouTube-Music.AppImage');

  const calls = () => {
    const log = join(root, 'calls');
    return existsSync(log) ? readFileSync(log, 'utf8') : '';
  };

  const run = (manager: string, args: string[], yml: string | null) => {
    const bin = join(root, 'bin');
    for (const tool of TOOLS) {
      const real = which(tool);
      if (real) symlinkSync(real, join(bin, tool));
    }
    const managers = ['apt-get', 'dnf', 'zypper'];
    for (const [name, source] of Object.entries(FAKES)) {
      // Cada caso deja solo su gestor, para que el script elija ese.
      if (managers.includes(name) && name !== manager) continue;
      const path = join(bin, name);
      writeFileSync(path, `#!/bin/sh\n${source}\n`);
      chmodSync(path, 0o755);
    }
    const serve = join(root, 'serve');
    writeFileSync(join(serve, 'api.json'), '{"tag_name": "v9.9.9"}\n');
    writeFileSync(join(serve, '512x512.png'), 'png');
    for (const name of ASSETS) writeFileSync(join(serve, name), body(name));
    if (yml !== null) writeFileSync(join(serve, 'latest-linux.yml'), yml);

    return spawnSync(which('bash') ?? '/bin/bash', [script, ...args], {
      encoding: 'utf8',
      timeout: 20_000,
      env: {
        PATH: bin,
        HOME: join(root, 'home'),
        TMPDIR: join(root, 'tmp'),
        SERVE: serve,
        CALLS: join(root, 'calls'),
      },
    });
  };

  const installed = (manager: string) =>
    new RegExp(`^(sudo ${manager}|${manager}) `, 'm');

  for (const { format, asset, manager, args } of FORMATS) {
    test(`C6: ${format} con sha512 correcto instala`, () => {
      const result = run(manager, args, manifest(goodHashes()));
      expect(result.status, result.stderr).toBe(0);
      expect(calls()).toMatch(/^curl .*latest-linux\.yml/m);
      if (manager) {
        expect(calls()).toMatch(installed(manager));
        expect(calls()).toContain(asset);
      } else {
        expect(readFileSync(appImage(), 'utf8')).toBe(body(asset));
      }
    });

    const bad = [
      {
        name: 'C7: sha512 distinto',
        yml: () => manifest({ ...goodHashes(), [asset]: hash('alterado') }),
      },
      { name: 'C8: sin latest-linux.yml', yml: () => null },
      {
        name: 'C8: latest-linux.yml sin ese archivo',
        yml: () => {
          const hashes = goodHashes();
          delete hashes[asset];
          return manifest(hashes);
        },
      },
    ];

    for (const { name, yml } of bad) {
      test(`${name} (${format}): falla sin instalar`, () => {
        mkdirSync(join(root, 'home', 'Applications'));
        if (!manager) writeFileSync(appImage(), 'versión anterior');

        const result = run(manager, args, yml());

        expect(result.error).toBeUndefined();
        expect(result.status, result.stdout).not.toBe(0);
        expect(calls()).not.toMatch(/^(sudo|apt-get|dnf|zypper) /m);
        if (!manager) {
          expect(readFileSync(appImage(), 'utf8')).toBe('versión anterior');
        }
      });
    }
  }

  test('C9: el .desktop de la AppImage declara youtubemusic://', () => {
    const result = run('', ['--appimage'], manifest(goodHashes()));
    expect(result.status, result.stderr).toBe(0);
    const desktop = readFileSync(
      join(root, 'home/.local/share/applications/youtube-music.desktop'),
      'utf8',
    ).split('\n');
    expect(desktop).toContain('MimeType=x-scheme-handler/youtubemusic;');
    expect(desktop).toContain(`Exec="${appImage()}" %U`);
  });
});

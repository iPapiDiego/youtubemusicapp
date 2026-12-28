import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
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

const which = (tool: string) =>
  (process.env.PATH ?? '')
    .split(delimiter)
    .map((dir) => join(dir, tool))
    .find((path) => existsSync(path));

const sha512 = (data: string | Buffer) =>
  createHash('sha512').update(data).digest('base64');

const APPIMAGE = 'YouTube-Music-x86_64.AppImage';
const DEB = 'YouTube-Music-amd64.deb';
const RPM = 'YouTube-Music-x86_64.rpm';

// Mismo formato que el latest-linux.yml publicado en la release.
const manifest = `version: 4.7.1
files:
  - url: ${APPIMAGE}
    sha512: ${sha512(APPIMAGE)}
    size: 141605042
    blockMapSize: 149702
  - url: ${DEB}
    sha512: ${sha512(DEB)}
    size: 113431732
  - url: ${RPM}
    sha512: ${sha512(RPM)}
    size: 100213302
path: ${APPIMAGE}
sha512: ${sha512('suelto')}
releaseDate: '2026-12-22T20:18:42.528Z'
`;

test.describe('install-linux.sh: funciones de integridad', () => {
  test.skip(process.platform === 'win32', 'necesita bash');

  let root: string;

  test.beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'glassy manifiesto '));
  });
  test.afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  /** Carga el script sin ejecutarlo y llama a una de sus funciones. */
  const call = (args: string[], path = process.env.PATH ?? '') => {
    const result = spawnSync(
      which('bash') ?? '/bin/bash',
      ['-c', 'source "$1"; shift; "$@"', 'bash', script, ...args],
      { encoding: 'utf8', env: { PATH: path, YTM_LIB_ONLY: '1' } },
    );
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trim();
  };

  test('manifest_sha512 lee cada paquete del latest-linux.yml', () => {
    const yml = join(root, 'latest-linux.yml');
    writeFileSync(yml, manifest);
    for (const name of [DEB, RPM, APPIMAGE]) {
      expect(call(['manifest_sha512', yml, name]), name).toBe(sha512(name));
    }
    expect(call(['manifest_sha512', yml, 'no-existe.deb'])).toBe('');
  });

  // Bytes variados, incluidos nulos y saltos de línea.
  const data = Buffer.from(Array.from({ length: 4096 }, (_, i) => i % 256));

  test('file_sha512 coincide con node:crypto usando openssl', () => {
    test.skip(!which('openssl'), 'no hay openssl');
    const file = join(root, 'paquete');
    writeFileSync(file, data);
    expect(call(['file_sha512', file])).toBe(sha512(data));
  });

  test('file_sha512 coincide con node:crypto usando sha512sum', () => {
    test.skip(
      process.platform !== 'linux',
      'sha512sum solo se garantiza en Linux',
    );
    const bin = join(root, 'bin');
    mkdirSync(bin);
    for (const tool of ['sha512sum', 'base64', 'sed', 'tr']) {
      symlinkSync(which(tool)!, join(bin, tool));
    }
    const file = join(root, 'paquete');
    writeFileSync(file, data);
    expect(call(['file_sha512', file], bin)).toBe(sha512(data));
  });
});

import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test } from '@playwright/test';

import { pickMacFile, resolveAppBundle, verifySha512 } from './mac-files';
import { UpdateError } from './types';

const files = [
  { url: 'YouTube-Music-x64.dmg.blockmap', sha512: 'a' },
  { url: 'YouTube-Music-arm64.dmg.blockmap', sha512: 'b' },
  { url: 'YouTube-Music-arm64.zip', sha512: 'c' },
  { url: 'YouTube-Music-x64.dmg', sha512: 'd' },
  { url: 'YouTube-Music-arm64.dmg', sha512: 'e' },
];

test.describe('pickMacFile', () => {
  test('elige el .dmg exacto de cada arquitectura', () => {
    expect(pickMacFile(files, 'arm64').sha512).toBe('e');
    expect(pickMacFile(files, 'x64').sha512).toBe('d');
  });

  test('lanza UpdateError si falta el .dmg de la arquitectura', () => {
    const onlyX64 = files.filter((f) => !f.url.includes('arm64.dmg'));
    onlyX64.push({ url: 'YouTube-Music-arm64.dmg.blockmap', sha512: 'b' });
    expect(() => pickMacFile(onlyX64, 'arm64')).toThrow(UpdateError);
    expect(() => pickMacFile([], 'x64')).toThrow(UpdateError);
  });
});

test.describe('verifySha512', () => {
  let dir: string;

  test.beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'glassy sha '));
  });

  test.afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const sha = (data: string) =>
    createHash('sha512').update(data).digest('base64');

  test('true cuando el hash en base64 coincide', async () => {
    const path = join(dir, 'YouTube-Music-arm64.dmg');
    writeFileSync(path, 'contenido del dmg');
    expect(await verifySha512(path, sha('contenido del dmg'))).toBe(true);
  });

  test('false cuando el hash es distinto', async () => {
    const path = join(dir, 'YouTube-Music-arm64.dmg');
    writeFileSync(path, 'contenido alterado');
    expect(await verifySha512(path, sha('contenido del dmg'))).toBe(false);
  });
});

test.describe('resolveAppBundle', () => {
  const inside = '/Contents/MacOS/YouTube Music';

  test('devuelve la ruta del .app', () => {
    expect(resolveAppBundle(`/Applications/YouTube Music.app${inside}`)).toBe(
      '/Applications/YouTube Music.app',
    );
  });

  test('null si se ejecuta desde un volumen (dmg)', () => {
    expect(
      resolveAppBundle(`/Volumes/YouTube Music/YouTube Music.app${inside}`),
    ).toBeNull();
  });

  test('null con App Translocation', () => {
    expect(
      resolveAppBundle(
        `/private/var/folders/ab/T/AppTranslocation/1234/d/YouTube Music.app${inside}`,
      ),
    ).toBeNull();
  });

  test('null si la ruta no es un .app', () => {
    expect(resolveAppBundle('/opt/YouTube Music/youtube-music')).toBeNull();
  });
});

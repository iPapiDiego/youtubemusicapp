import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test } from '@playwright/test';

import { installKeepingAppImage } from './appimage-guard';
import { UpdateError } from './types';

test.describe('installKeepingAppImage', () => {
  let root: string;
  let appImage: string;
  let next: string;

  test.beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'glassy app image '));
    appImage = join(root, 'YouTube Music.AppImage');
    next = join(root, 'descarga nueva');
    writeFileSync(appImage, 'anterior');
    chmodSync(appImage, 0o755);
    writeFileSync(next, 'nueva');
  });

  test.afterEach(() => {
    chmodSync(root, 0o755);
    rmSync(root, { recursive: true, force: true });
  });

  const expectPreserved = () => {
    expect(readFileSync(appImage, 'utf8')).toBe('anterior');
    expect(statSync(appImage).mode & 0o111).not.toBe(0);
    expect(readdirSync(root).filter((n) => n.includes('respaldo'))).toEqual([]);
  };

  test('éxito: queda la nueva y se borra el respaldo', () => {
    installKeepingAppImage(appImage, () => {
      unlinkSync(appImage);
      renameSync(next, appImage);
      return { failed: false, destination: appImage };
    });
    expect(readFileSync(appImage, 'utf8')).toBe('nueva');
    expect(readdirSync(root)).toEqual(['YouTube Music.AppImage']);
  });

  test('éxito con otro nombre de destino', () => {
    const destination = join(root, 'YouTube Music nueva.AppImage');
    installKeepingAppImage(appImage, () => {
      unlinkSync(appImage);
      renameSync(next, destination);
      return { failed: false, destination };
    });
    expect(existsSync(appImage)).toBe(false);
    expect(readdirSync(root)).toEqual(['YouTube Music nueva.AppImage']);
  });

  test('fallo con la AppImage borrada: se restaura', () => {
    expect(() =>
      installKeepingAppImage(appImage, () => {
        unlinkSync(appImage);
        throw new Error('mv falló');
      }),
    ).toThrow(UpdateError);
    expectPreserved();
  });

  test('destino vacío: se restaura', () => {
    expect(() =>
      installKeepingAppImage(appImage, () => {
        unlinkSync(appImage);
        writeFileSync(appImage, '');
        return { failed: false, destination: appImage };
      }),
    ).toThrow(UpdateError);
    expectPreserved();
  });

  test('fallo sin haber tocado nada: no sobra el respaldo', () => {
    expect(() =>
      installKeepingAppImage(appImage, () => ({
        failed: true,
        destination: appImage,
      })),
    ).toThrow(UpdateError);
    expectPreserved();
  });

  test.describe('sin poder crear el respaldo', () => {
    test.skip(process.getuid?.() === 0, 'root ignora los permisos');

    test('UpdateError sin intentar instalar', () => {
      chmodSync(root, 0o555);
      let attempts = 0;
      expect(() =>
        installKeepingAppImage(appImage, () => {
          attempts++;
          return { failed: false, destination: appImage };
        }),
      ).toThrow(UpdateError);
      expect(attempts).toBe(0);
      expect(readFileSync(appImage, 'utf8')).toBe('anterior');
    });
  });
});

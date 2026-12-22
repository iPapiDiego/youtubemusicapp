import { expect, test } from '@playwright/test';

import { detectKind, type KindEnvironment } from './kind';

const base: KindEnvironment = {
  platform: 'linux',
  isPackaged: true,
  execPath: '/opt/YouTube Music/youtube-music',
  isWritable: () => true,
};
const mac: KindEnvironment = {
  ...base,
  platform: 'darwin',
  execPath: '/Applications/YouTube Music.app/Contents/MacOS/YouTube Music',
};

test.describe('detectKind', () => {
  test('macOS: mac solo si el .app y su carpeta son escribibles', () => {
    expect(detectKind(mac)).toBe('mac');
    expect(
      detectKind({ ...mac, isWritable: (p) => p !== '/Applications' }),
    ).toBe('manual');
    expect(detectKind({ ...mac, isPackaged: false })).toBe('manual');
  });

  test('AppImage escribible, aunque se cuele package-type', () => {
    const env = {
      ...base,
      execPath: '/tmp/.mount_ab/youtube-music',
      appDir: '/tmp/.mount_ab',
      appImage: '/home/u/Applications/YouTube-Music.AppImage',
      packageType: 'deb',
    };
    expect(detectKind(env)).toBe('appimage');
    expect(detectKind({ ...env, isWritable: () => false })).toBe('manual');
  });

  test('deb y rpm según package-type, aunque se herede APPIMAGE', () => {
    expect(detectKind({ ...base, packageType: 'deb\n' })).toBe('deb');
    expect(
      detectKind({
        ...base,
        packageType: 'rpm',
        appImage: '/home/u/otra.AppImage',
        appDir: '/tmp/.mount_otra',
      }),
    ).toBe('rpm');
  });

  test('tar.gz y otros paquetes: manual', () => {
    expect(detectKind(base)).toBe('manual');
    expect(detectKind({ ...base, packageType: 'pacman' })).toBe('manual');
    expect(
      detectKind({
        ...base,
        execPath: '/home/u/ytm/youtube-music',
        packageType: 'deb',
      }),
    ).toBe('manual');
  });
});

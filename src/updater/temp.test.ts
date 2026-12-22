import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test } from '@playwright/test';

import { createOwnTemp, removeOrphanTempDirs } from './temp';

let root: string;

test.beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'glassy temporales '));
});
test.afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const DAY = 24 * 60 * 60 * 1000;
const TWO_DAYS = 2 * DAY;

const make = (name: string, ageMs: number) => {
  const path = join(root, name);
  mkdirSync(path);
  writeFileSync(join(path, 'YouTube-Music-arm64.dmg'), 'x');
  const time = new Date(Date.now() - ageMs);
  utimesSync(path, time, time);
  return path;
};

test('borra solo huérfanos viejos con el prefijo exacto', async () => {
  const update = make('glassy-update-abc', 2 * DAY);
  const about = make('glassy-about-abc', 2 * DAY);
  const recent = make('glassy-update-nuevo', DAY / 2);
  const others = [
    make('glassy-dmg-abc', 2 * DAY),
    make('x-glassy-update-abc', 2 * DAY),
    make('Glassy-update-may', 2 * DAY),
  ];
  mkdirSync(join(root, 'dentro'));
  const nested = make('dentro/glassy-update-abc', 2 * DAY);

  await removeOrphanTempDirs(root);

  expect(existsSync(update)).toBe(false);
  expect(existsSync(about)).toBe(false);
  for (const path of [recent, nested, ...others]) {
    expect(existsSync(path), path).toBe(true);
  }
});

test('no sigue enlaces ni toca lo de otro usuario', async () => {
  const target = make('ajeno', 2 * DAY);
  const link = join(root, 'glassy-update-enlace');
  symlinkSync(target, link);
  const mine = make('glassy-update-mio', 2 * DAY);

  const later = Date.now() + TWO_DAYS;
  await removeOrphanTempDirs(root, later, -1);
  expect(existsSync(mine)).toBe(true);

  await removeOrphanTempDirs(root, later);
  expect(existsSync(link)).toBe(true);
  expect(existsSync(join(target, 'YouTube-Music-arm64.dmg'))).toBe(true);
  expect(existsSync(mine)).toBe(false);
});

test('al salir borra las descargas propias', () => {
  const temp = createOwnTemp();
  const own = make('glassy-update-propio', 0);
  const other = make('glassy-update-otro', 0);
  temp.add(own);
  temp.removeOnQuit();
  expect(existsSync(own)).toBe(false);
  expect(existsSync(other)).toBe(true);
});

test('no borra mientras una instalación la necesita', async () => {
  const temp = createOwnTemp();
  const own = make('glassy-update-propio', 0);
  temp.add(own);
  await temp.hold(() => {
    temp.removeOnQuit();
    expect(existsSync(own)).toBe(true);
    return Promise.resolve();
  });
  // Si la instalación falló, el siguiente cierre ya la borra.
  temp.removeOnQuit();
  expect(existsSync(own)).toBe(false);
});

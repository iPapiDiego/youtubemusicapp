import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test } from '@playwright/test';

import { createSessionLoader, fetchTrackInfo } from './session';

test('una sola preparación a la vez, compartida por las descargas', async () => {
  let calls = 0;
  let finish = (_: string) => {};
  const session = createSessionLoader(() => {
    calls++;
    return new Promise<string>((resolve) => (finish = resolve));
  }, 1000);

  const first = session.get();
  const second = session.get();
  finish('yt');

  expect(await Promise.all([first, second])).toEqual(['yt', 'yt']);
  expect(await session.get()).toBe('yt');
  expect(calls).toBe(1);
});

test('si la preparación falla, la siguiente descarga reintenta', async () => {
  let calls = 0;
  const session = createSessionLoader(
    () =>
      ++calls === 1
        ? Promise.reject(new Error('sin red'))
        : Promise.resolve('yt'),
    1000,
  );

  await expect(session.get()).rejects.toThrow('sin red');
  expect(await session.get()).toBe('yt');
});

test('al pasar el tope aborta esa preparación y reintenta', async () => {
  const signals: AbortSignal[] = [];
  const session = createSessionLoader((signal) => {
    signals.push(signal);
    return signals.length === 1
      ? new Promise<string>(() => {})
      : Promise.resolve('yt');
  }, 10);

  await expect(session.get()).rejects.toThrow('Timed out');
  expect(signals[0].aborted).toBe(true);
  expect(await session.get()).toBe('yt');
  expect(signals[1].aborted).toBe(false);
});

test('una canción suelta espera la sesión y reintenta si falló', async () => {
  const asked: string[] = [];
  const yt = {
    music: {
      getInfo: (id: string) => {
        asked.push(id);
        return Promise.resolve(`info:${id}`);
      },
    },
  };
  let calls = 0;
  let finish = () => {};
  const loader = createSessionLoader<typeof yt>(() => {
    if (++calls === 1) return Promise.reject(new Error('sin red'));
    return new Promise((resolve) => (finish = () => resolve(yt)));
  }, 1000);

  await expect(fetchTrackInfo(loader.get, 'a')).rejects.toThrow('sin red');

  const next = fetchTrackInfo(loader.get, 'b');
  expect(asked).toEqual([]);
  finish();

  expect(await next).toEqual({ session: yt, info: 'info:b' });
  expect(calls).toBe(2);
});

test('el descargador no guarda la sesión en una variable global', () => {
  const source = readFileSync(join(import.meta.dirname, 'index.ts'), 'utf8');

  expect(source).not.toMatch(/^let yt\b/m);
  expect(source).toContain('fetchTrackInfo(ensureSession, id)');
});

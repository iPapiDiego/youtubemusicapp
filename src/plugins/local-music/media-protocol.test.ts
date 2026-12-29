import { fstatSync } from 'node:fs';
import { realpath, stat, symlink } from 'node:fs/promises';
import path from 'node:path';

import { expect, test } from '@playwright/test';

import { load, put, snapshot, tempDir } from './test-fixtures';

import type { MediaProtocolModule, MediaSource } from './types';

const ORIGIN = 'https://music.youtube.com';
const content = Buffer.from(Array.from({ length: 100 }, (_, i) => i));

const setup = async () => {
  const base = await tempDir();
  const root = path.join(base, 'musica');
  const song = await put(root, 'sub/cancion.mp3', content);
  const big = await put(root, 'grande.wav', Buffer.alloc(8 * 1024 * 1024));
  const secret = await put(base, 'secreto.mp3', 'SECRETO');
  await put(base, 'musica-vecina/v.mp3', 'SECRETO');
  await symlink(secret, path.join(root, 'fuga.mp3'));
  await symlink(base, path.join(root, 'fuga-carpeta'));

  const sources: Record<string, string> = {
    cancion: song,
    grande: big,
    fuera: secret,
    vecina: path.join(base, 'musica-vecina/v.mp3'),
    enlace: path.join(root, 'fuga.mp3'),
    enlaceCarpeta: path.join(root, 'fuga-carpeta/secreto.mp3'),
    puntos: `${root}/../secreto.mp3`,
    ausente: path.join(root, 'no-esta.mp3'),
    carpeta: path.join(root, 'sub'),
  };
  const { createMediaHandler } =
    await load<MediaProtocolModule>('media-protocol');
  const handle = createMediaHandler({
    resolve: (id): Promise<MediaSource | undefined> => {
      if (id === 'explota') {
        return Promise.reject(new Error(`ENOENT ${song}`));
      }
      return Promise.resolve(
        Object.hasOwn(sources, id) ? { path: sources[id], root } : undefined,
      );
    },
  });
  const request = (
    id: string,
    headers: Record<string, string> = {},
    method = 'GET',
  ) => handle(new Request(`glassy-local://track/${id}`, { method, headers }));
  return { base, root, song, big, request };
};

const bytes = async (response: Response) =>
  Buffer.from(await response.arrayBuffer());

/** Descriptores de este proceso que apuntan al archivo. */
const openHandles = async (file: string) => {
  const target = await stat(file);
  let count = 0;
  for (let fd = 3; fd < 4096; fd++) {
    try {
      const info = fstatSync(fd);
      if (info.ino === target.ino && info.dev === target.dev) count++;
    } catch {
      // Descriptor cerrado.
    }
  }
  return count;
};

const assertNoPaths = async (response: Response, base: string) => {
  const visible =
    JSON.stringify([...response.headers]) +
    response.statusText +
    (await response.text());
  for (const secret of [base, await realpath(base), 'SECRETO', 'cancion.mp3']) {
    expect(visible).not.toContain(secret);
  }
};

test.describe('createMediaHandler', () => {
  test('GET y HEAD completos', async () => {
    const { request, song } = await setup();

    const get = await request('cancion');
    expect(get.status).toBe(200);
    expect(get.headers.get('content-type')).toBe('audio/mpeg');
    expect(get.headers.get('content-length')).toBe('100');
    expect(get.headers.get('accept-ranges')).toBe('bytes');
    expect(await bytes(get)).toEqual(content);

    const head = await request('cancion', {}, 'HEAD');
    expect(head.status).toBe(200);
    expect(head.headers.get('content-length')).toBe('100');
    expect(head.body).toBeNull();
    await expect.poll(() => openHandles(song)).toBe(0);
  });

  test('rechaza otros métodos', async () => {
    const { request, base } = await setup();

    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
      const response = await request('cancion', {}, method);
      expect(response.status, method).toBe(405);
      await assertNoPaths(response, base);
    }
  });

  test('C2: Range simple, abierto y sufijo', async () => {
    const { request } = await setup();

    for (const [range, start, end] of [
      ['bytes=10-19', 10, 19],
      ['bytes=90-', 90, 99],
      ['bytes=-5', 95, 99],
      ['bytes=50-999999', 50, 99],
      ['bytes=0-0', 0, 0],
    ] as const) {
      const response = await request('cancion', { Range: range });
      expect(response.status, range).toBe(206);
      expect(response.headers.get('content-range')).toBe(
        `bytes ${start}-${end}/100`,
      );
      expect(response.headers.get('content-length')).toBe(
        String(end - start + 1),
      );
      expect(await bytes(response)).toEqual(content.subarray(start, end + 1));
    }
  });

  test('Range inválido o múltiple: 416', async () => {
    const { request, base } = await setup();

    for (const range of [
      'bytes=100-',
      'bytes=20-10',
      'bytes=-0',
      'bytes=-',
      'bytes=a-b',
      'items=0-1',
      'bytes=0-1,5-6',
    ]) {
      const response = await request('cancion', { Range: range });
      expect(response.status, range).toBe(416);
      expect(response.headers.get('content-range'), range).toBe('bytes */100');
      await assertNoPaths(response, base);
    }
  });

  test('id desconocido, archivo ausente o carpeta: 404', async () => {
    const { request, base } = await setup();

    for (const id of ['otro', 'ausente', 'carpeta', '__proto__']) {
      const response = await request(id);
      expect(response.status, id).toBe(404);
      await assertNoPaths(response, base);
    }
  });

  test('C6: nada fuera de la carpeta autorizada', async () => {
    const { request, base } = await setup();

    for (const id of [
      'fuera',
      'vecina',
      'enlace',
      'enlaceCarpeta',
      'puntos',
      '..%2Fsecreto.mp3',
      '%2e%2e%2f%2e%2e%2fsecreto.mp3',
      'cancion/../fuera',
    ]) {
      for (const method of ['GET', 'HEAD']) {
        const response = await request(id, {}, method);
        expect([400, 403, 404], id).toContain(response.status);
        await assertNoPaths(response, base);
      }
    }
  });

  test('un fallo interno no filtra la ruta', async () => {
    const { request, base } = await setup();

    const response = await request('explota');

    expect(response.status).toBeGreaterThanOrEqual(400);
    await assertNoPaths(response, base);
  });

  test('cierra el archivo al cancelar', async () => {
    const { request, big } = await setup();
    const response = await request('grande');
    const reader = response.body!.getReader();
    await reader.read();

    await reader.cancel();

    await expect.poll(() => openHandles(big)).toBe(0);
  });

  test('cierra el archivo al terminar', async () => {
    const { request, song } = await setup();

    await bytes(await request('cancion'));

    await expect.poll(() => openHandles(song)).toBe(0);
  });

  test('CORS solo para music.youtube.com', async () => {
    const { request } = await setup();
    const allowed = async (origin: string, range?: string) => {
      const response = await request('cancion', {
        Origin: origin,
        ...(range ? { Range: range } : {}),
      });
      await response.body?.cancel();
      return response.headers.get('access-control-allow-origin');
    };

    expect(await allowed(ORIGIN)).toBe(ORIGIN);
    expect(await allowed(ORIGIN, 'bytes=0-1')).toBe(ORIGIN);
    for (const origin of [
      'https://evil.example',
      'http://music.youtube.com',
      'https://music.youtube.com.evil.example',
      'null',
    ]) {
      expect(await allowed(origin), origin).toBeNull();
    }
  });

  test('C7: servir no cambia el original', async () => {
    const { request, root } = await setup();
    const before = await snapshot(root);

    await bytes(await request('cancion'));
    await bytes(await request('cancion', { Range: 'bytes=1-2' }));

    expect(await snapshot(root)).toEqual(before);
  });
});

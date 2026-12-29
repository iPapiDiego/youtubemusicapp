import { rename, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { expect, test } from '@playwright/test';

import {
  flac,
  load,
  m4a,
  mp3,
  oggOpus,
  oggVorbis,
  put,
  snapshot,
  tempDir,
  wav,
} from './test-fixtures';

import type { LibraryIndex, LibraryModule, LocalTrack } from './types';

const scan = async (
  ...args: Parameters<LibraryModule['scanFolders']>
): Promise<LibraryIndex> =>
  (await load<LibraryModule>('library')).scanFolders(...args);

const titles = (index: LibraryIndex) =>
  index.entries.map((entry) => entry.title).sort();

const idsByPath = (index: LibraryIndex) =>
  Object.fromEntries(
    index.entries.map((entry) => [entry.relativePath, entry.id]),
  );

const tags = { title: 'Titulo A', artist: 'Artista A', album: 'Album A' };

test.describe('scanFolders', () => {
  test('C1: recorre subcarpetas y todos los formatos nativos', async () => {
    const root = await tempDir();
    await put(root, 'uno.mp3', mp3());
    await put(root, 'a/dos.m4a', m4a());
    await put(root, 'a/b/tres.flac', flac());
    await put(root, 'a/b/c/cuatro.WAV', wav());
    await put(root, 'cinco.ogg', oggVorbis());
    await put(root, 'seis.opus', oggOpus());
    await put(root, 'portada.jpg', 'x');
    await put(root, 'notas.txt', 'x');

    const index = await scan([root]);

    expect(
      index.entries.map((entry) => `${entry.title}:${entry.format}`).sort(),
    ).toEqual([
      'cinco:ogg',
      'cuatro:wav',
      'dos:m4a',
      'seis:opus',
      'tres:flac',
      'uno:mp3',
    ]);
    for (const entry of index.entries) {
      expect(entry.available).toBe(true);
      expect(entry.root).toBe(root);
      expect(await stat(path.join(root, entry.relativePath))).toBeTruthy();
    }
  });

  test('lee título, artista, álbum y duración', async () => {
    const root = await tempDir();
    await put(root, 'x.wav', wav(2, tags));
    await put(root, 'y.flac', flac(tags));

    const index = await scan([root]);

    expect(index.entries).toHaveLength(2);
    for (const entry of index.entries) expect(entry).toMatchObject(tags);
    const byFormat = (format: string) =>
      index.entries.find((entry) => entry.format === format)!;
    expect(byFormat('wav').duration).toBeCloseTo(2, 1);
    expect(byFormat('flac').duration).toBeCloseTo(1, 1);
  });

  test('C4: sin etiquetas usa el nombre del archivo', async () => {
    const root = await tempDir();
    await put(root, '01. Mi canción vieja.wav', wav());

    const [entry] = (await scan([root])).entries;

    expect(entry).toMatchObject({
      title: '01. Mi canción vieja',
      artist: '',
      album: '',
    });
  });

  test('C4: un archivo dañado no detiene el resto', async () => {
    const root = await tempDir();
    await put(root, 'a-vacio.mp3', '');
    await put(root, 'b-roto.flac', 'fLaC\u0000\u00ff\u00ff\u00ff');
    await put(root, 'c-roto.m4a', Buffer.alloc(64, 0xff));
    await put(root, 'z-bueno.wav', wav());

    const index = await scan([root]);

    expect(index.entries.find((e) => e.title === 'z-bueno')?.available).toBe(
      true,
    );
    expect(
      index.entries.find((e) => e.title === 'a-vacio')?.available ?? false,
    ).toBe(false);
  });

  test('ignora ocultos y «._*»', async () => {
    const root = await tempDir();
    await put(root, 'visible.wav', wav());
    await put(root, '._visible.wav', wav());
    await put(root, '.oculto.wav', wav());
    await put(root, '.carpeta/dentro.wav', wav());

    expect(titles(await scan([root]))).toEqual(['visible']);
  });

  test('C6: no sigue enlaces simbólicos', async () => {
    const root = await tempDir();
    const outside = await tempDir();
    const secret = await put(outside, 'fuera.wav', wav());
    await put(root, 'dentro.wav', wav());
    await symlink(secret, path.join(root, 'enlace.wav'));
    await symlink(outside, path.join(root, 'enlace-carpeta'));
    await symlink(root, path.join(root, 'bucle'));

    expect(titles(await scan([root]))).toEqual(['dentro']);
  });

  test('ids aleatorios y opacos; las pistas entregadas no llevan rutas', async () => {
    const root = await tempDir();
    await put(root, 'secreto/nombre-reconocible.wav', wav());
    const delivered: LocalTrack[] = [];

    const first = await scan([root], {
      onBatch: (batch) => delivered.push(...batch),
    });
    const second = await scan([root]);

    expect(first.entries[0].id).toMatch(/^[\w-]{16,}$/);
    expect(first.entries[0].id).not.toContain('reconocible');
    expect(second.entries[0].id).not.toBe(first.entries[0].id);
    expect(delivered).toHaveLength(1);
    expect(Object.keys(delivered[0]).sort()).toEqual([
      'album',
      'artist',
      'available',
      'duration',
      'format',
      'id',
      'title',
    ]);
    expect(JSON.stringify(delivered)).not.toContain(root);
    expect(JSON.stringify(delivered)).not.toContain('secreto');
  });

  test('con previous conserva ids y reutiliza lo que no cambió', async () => {
    const root = await tempDir();
    const file = await put(root, 'x.wav', wav(0.001, tags));
    const date = new Date('2020-01-01T00:00:00Z');
    await utimes(file, date, date);
    const first = await scan([root]);

    // Mismo tamaño y fecha: no se vuelve a leer.
    await writeFile(file, wav(0.001, { ...tags, title: 'Titulo B' }));
    await utimes(file, date, date);
    const second = await scan([root], { previous: first });
    expect(second.entries[0]).toEqual(first.entries[0]);

    // Cambia la fecha: se relee y conserva el id.
    const later = new Date('2021-01-01T00:00:00Z');
    await utimes(file, later, later);
    await put(root, 'nueva.wav', wav());
    const third = await scan([root], { previous: second });
    expect(third.entries).toHaveLength(2);
    expect(third.entries.find((e) => e.relativePath === 'x.wav')).toMatchObject(
      { id: first.entries[0].id, title: 'Titulo B' },
    );
  });

  test('C5: raíz ausente = no disponibles; al volver, mismos ids', async () => {
    const parent = await tempDir();
    const disk = path.join(parent, 'disco');
    const other = await tempDir();
    await put(disk, 'a.wav', wav());
    await put(disk, 'sub/b.wav', wav());
    await put(other, 'c.wav', wav());
    const first = await scan([disk, other]);

    await rename(disk, `${disk}-desconectado`);
    const gone = await scan([disk, other], { previous: first });
    expect(idsByPath(gone)).toEqual(idsByPath(first));
    expect(
      Object.fromEntries(gone.entries.map((e) => [e.title, e.available])),
    ).toEqual({ a: false, b: false, c: true });

    await rename(`${disk}-desconectado`, disk);
    const back = await scan([disk, other], { previous: gone });
    expect(idsByPath(back)).toEqual(idsByPath(first));
    expect(back.entries.every((e) => e.available)).toBe(true);
  });

  test('cancelado antes de empezar conserva el índice anterior', async () => {
    const root = await tempDir();
    await put(root, 'a.wav', wav());
    const previous = await scan([root]);
    const controller = new AbortController();
    controller.abort();

    const result = await scan([root], {
      previous,
      signal: controller.signal,
    });

    expect(result.entries).toEqual(previous.entries);
  });

  test('cancelado a medias conserva el índice anterior', async () => {
    test.setTimeout(60_000);
    const root = await tempDir();
    for (let i = 0; i < 1500; i++)
      await put(root, `d${i % 15}/${i}.wav`, wav());
    const previous = await scan([root]);
    const controller = new AbortController();

    const result = await scan([root], {
      previous,
      signal: controller.signal,
      onBatch: () => controller.abort(),
    });

    expect(idsByPath(result)).toEqual(idsByPath(previous));
    expect(result.entries.every((e) => e.available)).toBe(true);
  });

  test('C1: 10 000 archivos llegan por lotes sin bloquear', async () => {
    test.setTimeout(300_000);
    const root = await tempDir();
    const data = wav();
    for (let i = 0; i < 100; i++) {
      await Promise.all(
        Array.from({ length: 100 }, (_, j) =>
          put(root, `album-${i}/${j}.wav`, data),
        ),
      );
    }
    const sizes: number[] = [];
    let ticks = 0;
    let ticksAtFirstBatch = -1;
    const timer = setInterval(() => ticks++, 5);
    const started = Date.now();

    const index = await scan([root], {
      onBatch: (batch) => {
        if (ticksAtFirstBatch < 0) ticksAtFirstBatch = ticks;
        sizes.push(batch.length);
      },
    });
    clearInterval(timer);

    expect(Date.now() - started).toBeLessThan(120_000);
    expect(index.entries).toHaveLength(10_000);
    expect(new Set(index.entries.map((e) => e.id)).size).toBe(10_000);
    expect(sizes.length).toBeGreaterThanOrEqual(10);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(1000);
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(10_000);
    // El bucle de eventos siguió vivo entre el primer lote y el final.
    expect(ticks).toBeGreaterThan(ticksAtFirstBatch);
  });

  test('C7: no cambia ni crea nada en la biblioteca', async () => {
    const root = await tempDir();
    await put(root, 'a.mp3', mp3());
    await put(root, 'sub/b.wav', wav(1, tags));
    await put(root, 'sub/roto.flac', 'fLaC');
    await put(root, '._b.wav', 'x');
    const before = await snapshot(root);

    const first = await scan([root]);
    await scan([root], { previous: first });

    expect(await snapshot(root)).toEqual(before);
  });
});

import { execFileSync } from 'node:child_process';
import { readdir, readFile, stat, symlink } from 'node:fs/promises';
import path from 'node:path';

import { expect, test } from '@playwright/test';

import { aiff, fakeBinary, protectedWma, silentApe } from './formats-fixtures';
import { load, m4a, mp3, put, snapshot, tempDir, wav } from './test-fixtures';

import type { DecoderModule, DecoderOptions } from './decoder';
import type { MediaProtocolModule, MediaSource } from './types';

const REAL = process.env.LOCAL_MUSIC_TEST_FFMPEG;
const ID = 'track-000000000001';
const ID2 = 'track-000000000002';
const ID3 = 'track-000000000003';

const setup = async (options: Partial<DecoderOptions> = {}) => {
  const root = await tempDir();
  const dir = options.dir ?? path.join(await tempDir(), 'decoded');
  const { createDecoder } = await load<DecoderModule>('decoder');
  const decoder = createDecoder({ binary: REAL, dir, ...options });
  const song = async (
    name: string,
    data: Uint8Array,
  ): Promise<MediaSource> => ({ root, path: await put(root, name, data) });
  const temps = () => readdir(dir).catch(() => [] as string[]);
  return { root, dir, decoder, song, temps };
};

/** Un FFmpeg falso que entrega un WAV fijo. */
const copying = async () => {
  const sample = path.join(await tempDir(), 'out.wav');
  await put(path.dirname(sample), 'out.wav', wav(1));
  return fakeBinary(`/bin/cat '${sample}'`);
};

const code = (promise: Promise<unknown>) =>
  promise.then(
    () => 'resolved',
    (error: { code?: string }) => error.code,
  );

test.describe('decoder', () => {
  test('F1: lo que Electron abre solo no pasa por FFmpeg', async () => {
    const { decoder, song, temps } = await setup({ binary: undefined });
    for (const [name, data] of [
      ['a.mp3', mp3()],
      ['b.wav', wav()],
      ['c.m4a', m4a()],
    ] as const)
      expect(await decoder.open(ID, await song(name, data))).toBeUndefined();
    expect(await temps()).toEqual([]);
  });

  test('F1: decide por el contenido, no por la extensión', async () => {
    const { decoder, song } = await setup({ binary: await copying() });
    const file = await decoder.open(ID, await song('es-aiff.mp3', aiff()));
    expect(file).toBeDefined();
    await file!.close();
    expect(
      await decoder.open(ID2, await song('es-mp3.wma', mp3())),
    ).toBeUndefined();
    await decoder.stop();
  });

  test('F4: argumentos fijos, solo descriptores, sin rutas ni entorno', async () => {
    const log = path.join(await tempDir(), 'args');
    const sample = path.join(await tempDir(), 'out.wav');
    await put(path.dirname(sample), 'out.wav', wav(1));
    const binary = await fakeBinary(
      `printf '%s\\n' "$@" > '${log}'\n/usr/bin/env > '${log}.env'\n/bin/cat '${sample}'`,
    );
    const { decoder, song, root, dir } = await setup({ binary });
    process.env.LOCAL_MUSIC_SECRET = 'x';
    const file = await decoder.open(ID, await song('mi cancion.aiff', aiff()));
    delete process.env.LOCAL_MUSIC_SECRET;
    await file!.close();
    const args = (await readFile(log, 'utf8')).trim().split('\n');
    expect(args).toContain('-nostdin');
    expect(args[args.indexOf('-protocol_whitelist') + 1]).toBe('fd');
    expect(args[args.indexOf('-i') + 1]).toBe('fd:');
    expect(args.at(-1)).toBe('fd:');
    for (const arg of args) {
      expect(arg).not.toContain(root);
      expect(arg).not.toContain(dir);
      expect(arg).not.toContain('cancion');
    }
    expect(await readFile(`${log}.env`, 'utf8')).not.toContain(
      'LOCAL_MUSIC_SECRET',
    );
    await decoder.stop();
  });

  test('F4: no sigue enlaces ni sale de la carpeta', async () => {
    const { decoder, root, temps } = await setup({ binary: await copying() });
    const outside = await put(await tempDir(), 'fuera.aiff', aiff());
    await symlink(outside, path.join(root, 'enlace.aiff'));
    for (const file of [outside, path.join(root, 'enlace.aiff')])
      await expect(decoder.open(ID, { root, path: file })).rejects.toBeTruthy();
    expect(await temps()).toEqual([]);
  });

  test('F5: sin FFmpeg, DRM, dañado o fallo: error y ningún temporal', async () => {
    for (const binary of [undefined, '/no/existe/ffmpeg']) {
      const { decoder, song, temps } = await setup({ binary });
      expect(await code(decoder.open(ID, await song('a.aiff', aiff())))).toBe(
        'missing',
      );
      expect(await temps()).toEqual([]);
    }
    const failing = await setup({ binary: await fakeBinary('exit 1') });
    expect(
      await code(
        failing.decoder.open(ID, await failing.song('p.wma', protectedWma())),
      ),
    ).toBe('drm');
    expect(
      await code(
        failing.decoder.open(ID, await failing.song('a.aiff', aiff())),
      ),
    ).toBe('failed');
    expect(await failing.temps()).toEqual([]);
    const silent = await setup({ binary: await fakeBinary('exit 0') });
    expect(
      await code(silent.decoder.open(ID, await silent.song('a.aiff', aiff()))),
    ).toBe('failed');
    expect(await silent.temps()).toEqual([]);
  });

  test('F4: límite de tiempo y cancelación al cambiar de canción', async () => {
    const binary = await fakeBinary('exec /bin/sleep 30');
    const slow = await setup({ binary, timeoutMs: 200 });
    expect(
      await code(slow.decoder.open(ID, await slow.song('a.aiff', aiff()))),
    ).toBe('timeout');
    expect(await slow.temps()).toEqual([]);

    const { decoder, song, temps } = await setup({ binary });
    for (const cancel of [
      () => decoder.retain([ID2]),
      () => decoder.clear(),
      () => decoder.stop(),
    ]) {
      const pending = code(decoder.open(ID, await song('a.aiff', aiff())));
      await expect.poll(async () => (await temps()).length).toBe(1);
      const started = Date.now();
      await cancel();
      expect(await pending).toBe('cancelled');
      expect(Date.now() - started).toBeLessThan(5000);
      expect(await temps()).toEqual([]);
    }
  });

  test('F3: carpeta privada, purga al arrancar, tope de entradas y borrado', async () => {
    const dir = path.join(await tempDir(), 'decoded');
    await put(dir, 'resto-de-un-cierre-brusco.wav', wav());
    const { decoder, song, temps } = await setup({
      binary: await copying(),
      dir,
      maxEntries: 2,
    });
    const open = async (id: string) => {
      const file = await decoder.open(id, await song(`${id}.aiff`, aiff()));
      const info = await file!.stat();
      await file!.close();
      return info;
    };
    expect((await open(ID)).mode & 0o777).toBe(0o600);
    expect((await stat(dir)).mode & 0o777).toBe(0o700);
    expect(await temps()).toHaveLength(1);
    await open(ID2);
    await open(ID3);
    expect(await temps()).toHaveLength(2);
    await decoder.retain([ID3]);
    expect(await temps()).toHaveLength(1);
    await decoder.stop();
    expect(await temps()).toEqual([]);
  });

  test('F3: una salida o una duración por encima del límite se rechaza', async () => {
    const big = await setup({ binary: await copying(), maxFileBytes: 1000 });
    expect(
      await code(big.decoder.open(ID, await big.song('a.aiff', aiff()))),
    ).toBe('too-large');
    expect(await big.temps()).toEqual([]);
    const long = await setup({
      binary: await copying(),
      maxDurationSeconds: 1,
    });
    expect(
      await code(long.decoder.open(ID, await long.song('a.aiff', aiff(3)))),
    ).toBe('too-long');
  });
});

test.describe('decoder con FFmpeg real', () => {
  test.skip(!REAL, 'Definir LOCAL_MUSIC_TEST_FFMPEG');

  const handler = async (
    sources: Record<string, MediaSource>,
    decoder: Parameters<
      MediaProtocolModule['createMediaHandler']
    >[0]['decoder'],
  ) => {
    const { createMediaHandler } =
      await load<MediaProtocolModule>('media-protocol');
    const handle = createMediaHandler({
      resolve: (id) => Promise.resolve(sources[id]),
      decoder,
    });
    return (id: string, headers: Record<string, string> = {}, method = 'GET') =>
      handle(new Request(`glassy-local://track/${id}`, { method, headers }));
  };

  test('F2 y F6: AIFF y APE salen como WAV con Range; el original no cambia', async () => {
    const { decoder, song, root } = await setup();
    const sources = {
      [ID]: await song('a.aiff', aiff(2)),
      [ID2]: await song('b.ape', silentApe(3)),
    };
    const before = await snapshot(root);
    const request = await handler(sources, decoder);
    for (const [id, seconds, rate, channels] of [
      [ID, 2, 8000, 1],
      [ID2, 3, 44_100, 2],
    ] as const) {
      const full = await request(id);
      expect(full.status).toBe(200);
      expect(full.headers.get('content-type')).toBe('audio/wav');
      const body = Buffer.from(await full.arrayBuffer());
      expect(body.subarray(0, 4).toString()).toBe('RIFF');
      expect(body.length).toBeGreaterThan(seconds * rate * channels * 2);
      const audioBytes = seconds * rate * channels * 2;
      expect(body.length).toBeLessThan(audioBytes + 200);
      const range = await request(id, { range: 'bytes=1000-1999' });
      expect(range.status).toBe(206);
      expect(Buffer.from(await range.arrayBuffer())).toEqual(
        body.subarray(1000, 2000),
      );
    }
    await decoder.stop();
    expect(await snapshot(root)).toEqual(before);
  });

  test('F5: dañado, protegido o sin FFmpeg responde 415', async () => {
    const { decoder, song } = await setup();
    const sources = {
      [ID]: await song('p.wma', protectedWma()),
      [ID2]: await song('roto.aiff', Buffer.from('FORM\0\0\0\u0004AIFF')),
    };
    const request = await handler(sources, decoder);
    expect((await request(ID)).status).toBe(415);
    expect((await request(ID2)).status).toBe(415);
    const missing = await setup({ binary: undefined });
    const other = await handler(
      { [ID]: await missing.song('a.aiff', aiff()) },
      missing.decoder,
    );
    expect((await other(ID)).status).toBe(415);
    await decoder.stop();
  });

  test('F1 y F2: WMA y ALAC se decodifican', async () => {
    const encoders = execFileSync(REAL!, ['-hide_banner', '-encoders'], {
      encoding: 'utf8',
    });
    test.skip(!encoders.includes('wmav2'), 'FFmpeg sin codificadores');
    const { decoder, root } = await setup();
    for (const [name, codec] of [
      ['a.wma', 'wmav2'],
      ['b.m4a', 'alac'],
    ]) {
      const file = path.join(root, name);
      execFileSync(REAL!, [
        ...['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i'],
        ...['sine=frequency=440:duration=1', '-c:a', codec, file],
      ]);
      const out = await decoder.open(name === 'a.wma' ? ID : ID2, {
        root,
        path: file,
      });
      expect((await out!.stat()).size).toBeGreaterThan(80_000);
      await out!.close();
    }
    await decoder.stop();
  });
});

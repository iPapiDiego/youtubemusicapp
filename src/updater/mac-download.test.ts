import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test } from '@playwright/test';

import { downloadVerified } from './mac-download';
import { UpdateError } from './types';

const content = 'contenido del dmg';
const sha512 = createHash('sha512').update(content).digest('base64');

test.describe('downloadVerified', () => {
  let root: string;

  test.beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'glassy descarga '));
  });
  test.afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  const run = (
    body: BodyInit,
    extra: { size?: number; idleMs?: number } = {},
  ) => {
    const percents: number[] = [];
    const result = downloadVerified({
      url: 'https://example.invalid/app.dmg',
      fileName: 'app.dmg',
      sha512,
      tmpRoot: root,
      fetcher: () => Promise.resolve(new Response(body)),
      onProgress: (p) => percents.push(p),
      ...extra,
    });
    return { result, percents };
  };

  test('guarda el archivo y da el progreso', async () => {
    const { result, percents } = run(content, { size: content.length });
    expect(readFileSync((await result).path, 'utf8')).toBe(content);
    expect(percents.at(-1)).toBe(100);
  });

  test('checksum distinto: UpdateError y no queda nada', async () => {
    const error = await run('alterado').result.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UpdateError);
    expect((error as UpdateError).code).toBe('checksum');
    expect(readdirSync(root)).toEqual([]);
  });

  test('más grande de lo anunciado: se corta y no queda nada', async () => {
    await expect(run(content, { size: 3 }).result).rejects.toThrow(UpdateError);
    expect(readdirSync(root)).toEqual([]);
  });

  test('sin datos durante demasiado tiempo: falla y no queda nada', async () => {
    const stalled = new ReadableStream<Uint8Array>({ start() {} });
    await expect(run(stalled, { idleMs: 50 }).result).rejects.toThrow();
    expect(readdirSync(root)).toEqual([]);
  });
});

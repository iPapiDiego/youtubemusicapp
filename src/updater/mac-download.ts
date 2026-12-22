import { mkdtemp, open, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { verifySha512 } from './mac-files';
import { UpdateError } from './types';

const DEFAULT_IDLE_MS = 60_000;
// Tope cuando la release no declara el tamaño.
const DEFAULT_MAX_BYTES = 1024 * 1024 * 1024;

export interface VerifiedDownloadOptions {
  url: string;
  fileName: string;
  sha512: string;
  size?: number;
  /** Carpeta donde crear el directorio temporal. */
  tmpRoot: string;
  fetcher: (url: string, init: { signal: AbortSignal }) => Promise<Response>;
  onProgress: (percent: number) => void;
  /** Avisa del directorio nada más crearlo, para poder borrarlo al salir. */
  onDirectory?: (directory: string) => void;
  idleMs?: number;
}

/**
 * Descarga a un directorio nuevo y comprueba el sha512. Ante cualquier fallo
 * borra el directorio entero; si todo va bien, devuelve ambas rutas.
 */
export const downloadVerified = async ({
  url,
  fileName,
  sha512,
  size,
  tmpRoot,
  fetcher,
  onProgress,
  onDirectory,
  idleMs = DEFAULT_IDLE_MS,
}: VerifiedDownloadOptions): Promise<{ directory: string; path: string }> => {
  const directory = await mkdtemp(join(tmpRoot, 'glassy-update-'));
  onDirectory?.(directory);
  const path = join(directory, fileName);
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Corta aunque fetch no reaccione a la señal.
  const stalled = new Promise<never>((_, reject) => {
    abort.signal.addEventListener('abort', () =>
      reject(new Error('La descarga dejó de recibir datos')),
    );
  });
  stalled.catch(() => {});
  const touch = () => {
    clearTimeout(timer);
    timer = setTimeout(() => abort.abort(), idleMs);
  };

  try {
    touch();
    const response = await Promise.race([
      fetcher(url, { signal: abort.signal }),
      stalled,
    ]);
    if (!response.ok || !response.body) {
      throw new Error(`Respuesta HTTP ${response.status}`);
    }

    const total = size ?? Number(response.headers.get('content-length') ?? 0);
    const limit = size ?? DEFAULT_MAX_BYTES;
    const reader = response.body.getReader();
    const file = await open(path, 'wx');
    let received = 0;
    try {
      for (;;) {
        touch();
        const { done, value } = await Promise.race([reader.read(), stalled]);
        if (done) break;
        received += value.byteLength;
        if (received > limit) {
          throw new UpdateError('checksum', 'La descarga supera su tamaño');
        }
        await file.writeFile(value);
        if (total > 0) onProgress((received / total) * 100);
      }
    } finally {
      await file.close();
    }
    clearTimeout(timer);

    if (!(await verifySha512(path, sha512))) {
      throw new UpdateError('checksum');
    }
    return { directory, path };
  } catch (error) {
    abort.abort();
    await rm(directory, { recursive: true, force: true });
    throw error;
  } finally {
    clearTimeout(timer);
  }
};

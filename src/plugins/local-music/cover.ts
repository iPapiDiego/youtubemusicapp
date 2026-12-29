import { readdir } from 'node:fs/promises';
import path from 'node:path';

import { openAuthorizedFile, parseAuthorizedFile } from './authorized-file';

import type { MediaSource } from './types';

export const MAX_COVER_BYTES = 4 * 1024 * 1024;

export const imageMime = (data: Uint8Array): string | undefined => {
  if (
    data.length >= 3 &&
    data[0] === 0xff &&
    data[1] === 0xd8 &&
    data[2] === 0xff
  )
    return 'image/jpeg';
  if (
    data.length >= 8 &&
    [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => data[i] === v)
  )
    return 'image/png';
  if (
    data.length >= 12 &&
    String.fromCharCode(...data.subarray(0, 4)) === 'RIFF' &&
    String.fromCharCode(...data.subarray(8, 12)) === 'WEBP'
  )
    return 'image/webp';
  return undefined;
};

type Cover = { bytes: Uint8Array; mime: string };

/** En este orden; la extensión solo elige candidatas, manda el contenido. */
const FOLDER_NAMES = ['cover', 'folder', 'front', 'album'];
const FOLDER_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp'];

/**
 * Imagen de la carpeta de la canción, con las mismas garantías que el audio:
 * dentro de la carpeta autorizada, sin enlaces y de tamaño acotado.
 */
const readFolderCover = async (
  source: MediaSource,
  signal?: AbortSignal,
): Promise<Cover | undefined> => {
  const directory = path.dirname(source.path);
  const names = await readdir(directory);
  const rank = (name: string) => {
    const { name: base, ext } = path.parse(name.toLowerCase());
    const order = FOLDER_NAMES.indexOf(base);
    const type = FOLDER_EXTENSIONS.indexOf(ext);
    return order < 0 || type < 0
      ? -1
      : (order * FOLDER_EXTENSIONS.length) + type;
  };
  const candidates = names
    .filter((name) => rank(name) >= 0)
    .sort((a, b) => rank(a) - rank(b));
  for (const name of candidates) {
    if (signal?.aborted) return undefined;
    try {
      const file = await openAuthorizedFile({
        root: source.root,
        path: path.join(directory, name),
      });
      try {
        const { size } = await file.stat();
        if (size > MAX_COVER_BYTES) continue;
        // Un byte de más delata un archivo que creció mientras se leía.
        const buffer = new Uint8Array(size + 1);
        let length = 0;
        while (length < buffer.length) {
          const { bytesRead } = await file.read(
            buffer,
            length,
            buffer.length - length,
            length,
          );
          if (!bytesRead) break;
          length += bytesRead;
        }
        if (length > size) continue;
        const bytes = buffer.subarray(0, length);
        const mime = imageMime(bytes);
        if (mime) return { bytes, mime };
      } finally {
        await file.close();
      }
    } catch {
      // Un enlace o un archivo ilegible no cuentan como carátula.
    }
  }
  return undefined;
};

const readEmbeddedCover = async (
  source: MediaSource,
  signal?: AbortSignal,
): Promise<Cover | undefined> => {
  try {
    const metadata = await parseAuthorizedFile(
      source,
      { maxMemoryAllocation: MAX_COVER_BYTES },
      signal,
    );
    for (const picture of metadata.common.picture ?? []) {
      const mime = imageMime(picture.data);
      if (
        mime &&
        picture.data.byteLength <= MAX_COVER_BYTES &&
        picture.format.toLowerCase() === mime
      )
        return { bytes: picture.data, mime };
    }
  } catch {
    // Invalid or oversized embedded artwork is treated as absent.
  }
  return undefined;
};

/** La incrustada manda; si no hay, la imagen de la carpeta. */
export const readCover = async (
  source: MediaSource,
  signal?: AbortSignal,
): Promise<Cover | undefined> => {
  const embedded = await readEmbeddedCover(source, signal);
  if (embedded) return embedded;
  try {
    // Solo si la canción misma se puede abrir: la carpeta no se mira a ciegas.
    await (await openAuthorizedFile(source)).close();
    return await readFolderCover(source, signal);
  } catch {
    return undefined;
  }
};

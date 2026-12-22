import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { posix } from 'node:path';

import { UpdateError } from './types';

export interface MacUpdateFile {
  url: string;
  sha512: string;
  size?: number;
}

/** El .dmg con el nombre fijo de la arquitectura (ni blockmap ni zip). */
export const pickMacFile = <T extends MacUpdateFile>(
  files: T[],
  arch: 'arm64' | 'x64',
): T => {
  const name = `YouTube-Music-${arch}.dmg`;
  const file = files.find((f) => posix.basename(f.url) === name);
  if (!file) throw new UpdateError('unknown', `La release no trae ${name}`);
  return file;
};

export const verifySha512 = async (
  path: string,
  expectedBase64: string,
): Promise<boolean> => {
  const hash = createHash('sha512');
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk as Buffer);
  }
  return hash.digest('base64') === expectedBase64;
};

/**
 * Ruta del .app que contiene al ejecutable. null si no es un .app o si no se
 * puede reemplazar (abierto desde un dmg o con App Translocation).
 */
export const resolveAppBundle = (execPath: string): string | null => {
  const bundle = /^(.+?\.app)\/Contents\/MacOS\/[^/]+$/.exec(execPath)?.[1];
  if (
    !bundle ||
    bundle.startsWith('/Volumes/') ||
    bundle.includes('/AppTranslocation/')
  ) {
    return null;
  }
  return bundle;
};

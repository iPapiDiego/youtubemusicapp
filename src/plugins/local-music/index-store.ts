import { randomBytes } from 'node:crypto';
import { readFile, rename, unlink, writeFile } from 'node:fs/promises';

import { withFileNames } from './file-name';

import type { IndexEntry, LibraryIndex } from './types';

const isEntry = (value: unknown): value is IndexEntry => {
  if (!value || typeof value !== 'object') return false;
  const e = value as Record<string, unknown>;
  return (
    ['id', 'title', 'artist', 'album', 'root', 'relativePath'].every(
      (key) => typeof e[key] === 'string',
    ) &&
    ['duration', 'size', 'mtimeMs'].every(
      (key) => typeof e[key] === 'number' && Number.isFinite(e[key]),
    ) &&
    [
      'mp3',
      'm4a',
      'flac',
      'wav',
      'ogg',
      'opus',
      'wma',
      'alac',
      'aiff',
      'ape',
    ].includes(e.format as string) &&
    typeof e.available === 'boolean'
  );
};

export const loadIndex = async (
  file: string,
): Promise<LibraryIndex | undefined> => {
  try {
    const index: unknown = JSON.parse(await readFile(file, 'utf8'));
    if (!index || typeof index !== 'object') return undefined;
    const value = index as Record<string, unknown>;
    if (
      value.version !== 1 ||
      !Array.isArray(value.entries) ||
      !value.entries.every(isEntry)
    )
      return undefined;
    // Los índices de antes guardaban el nombre del archivo como título.
    return {
      ...(index as LibraryIndex),
      entries: value.entries.map(withFileNames),
    };
  } catch {
    return undefined;
  }
};

export const saveIndex = async (
  file: string,
  index: LibraryIndex,
): Promise<void> => {
  const temp = `${file}.${randomBytes(12).toString('hex')}.tmp`;
  try {
    await writeFile(temp, JSON.stringify(index), { mode: 0o600, flag: 'wx' });
    await rename(temp, file);
  } finally {
    await unlink(temp).catch(() => {});
  }
};

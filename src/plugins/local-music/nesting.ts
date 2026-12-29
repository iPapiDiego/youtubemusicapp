// Carpetas que se contienen: la de fuera absorbe a las de dentro.
import { stat } from 'node:fs/promises';
import path from 'node:path';

import type { IndexEntry } from './types';

const identity = (folder: string) =>
  stat(folder).then(
    (info) => `${info.dev}:${info.ino}`,
    () => undefined,
  );

/**
 * Ruta de `child` vista desde `parent`: `''` si son la misma carpeta y `null`
 * si no está dentro. Compara tramos enteros; que dos nombres escritos distinto
 * sean la misma carpeta lo dice el sistema de archivos, si está conectado.
 */
export const pathInside = async (parent: string, child: string) => {
  const direct = path.relative(parent, child);
  if (
    direct !== '..' &&
    !direct.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(direct)
  )
    return direct;
  const target = await identity(parent);
  if (!target) return null;
  const tail: string[] = [];
  for (
    let current = child;
    current !== path.dirname(current);
    current = path.dirname(current)
  ) {
    if ((await identity(current)) === target) return tail.join(path.sep);
    tail.unshift(path.basename(current));
  }
  return null;
};

/**
 * Pasa a `parent` las canciones de `child`, con sus ids. Un archivo que ya
 * estuviera en las dos queda una vez: la disponible o, si no, la de `child`.
 */
export const moveEntries = (
  entries: readonly IndexEntry[],
  child: string,
  parent: { path: string; available: boolean },
  inside: string,
): IndexEntry[] => {
  const byFile = new Map<string, IndexEntry>();
  const moved = entries
    .filter((entry) => entry.root === child)
    .map((entry) => ({
      ...entry,
      root: parent.path,
      relativePath: path.join(inside, entry.relativePath),
      available: entry.available && parent.available,
    }));
  for (const entry of [
    ...moved,
    ...entries.filter((entry) => entry.root !== child),
  ]) {
    const file = path.join(entry.root, entry.relativePath);
    const kept = byFile.get(file);
    if (!kept || (!kept.available && entry.available)) byFile.set(file, entry);
  }
  return [...byFile.values()];
};

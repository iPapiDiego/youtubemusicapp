import { rmSync } from 'node:fs';
import { lstat, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

const PREFIXES = ['glassy-update-', 'glassy-about-'];
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * Borra los temporales que dejó un cierre forzado. Solo directorios directos
 * de `tmpRoot`, del usuario actual y con más de 24 h (para no tocar los de otra
 * instancia); no sigue enlaces.
 */
export const removeOrphanTempDirs = async (
  tmpRoot: string,
  now = Date.now(),
  uid = process.getuid?.(),
): Promise<void> => {
  for (const name of await readdir(tmpRoot)) {
    if (!PREFIXES.some((prefix) => name.startsWith(prefix))) continue;
    const path = join(tmpRoot, name);
    try {
      const stats = await lstat(path);
      if (
        !stats.isDirectory() ||
        (uid !== undefined && stats.uid !== uid) ||
        now - stats.mtimeMs <= MAX_AGE_MS
      ) {
        continue;
      }
      await rm(path, { recursive: true, force: true });
    } catch {
      // Otro proceso lo borró o no se puede: se intentará otro día.
    }
  }
};

/** Los directorios de descarga de este proceso. */
export const createOwnTemp = () => {
  const directories = new Set<string>();
  let holds = 0;

  return {
    add(directory: string) {
      directories.add(directory);
    },
    async discard(directory: string) {
      await rm(directory, { recursive: true, force: true });
      directories.delete(directory);
    },
    /** Mientras dura `task` (una instalación), el cierre no borra nada. */
    async hold<T>(task: () => Promise<T>): Promise<T> {
      holds++;
      try {
        return await task();
      } finally {
        holds--;
      }
    },
    /** Síncrono: se llama cuando el proceso ya está saliendo. */
    removeOnQuit() {
      if (holds > 0) return;
      for (const directory of directories) {
        try {
          rmSync(directory, { recursive: true, force: true });
        } catch {
          // La limpieza de arranque lo recogerá.
        }
      }
      directories.clear();
    },
  };
};

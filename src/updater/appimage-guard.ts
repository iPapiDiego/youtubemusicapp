import {
  chmodSync,
  constants,
  copyFileSync,
  linkSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { UpdateError } from './types';

export interface InstallAttempt {
  failed: boolean;
  /** Dónde quedó la AppImage nueva. */
  destination: string;
}

const isUsable = (path: string) => {
  try {
    const stats = statSync(path);
    return stats.isFile() && stats.size > 0;
  } catch {
    return false;
  }
};

const sameFile = (a: string, b: string) => {
  try {
    return statSync(a).ino === statSync(b).ino;
  } catch {
    return false;
  }
};

/**
 * electron-updater borra la AppImage antes de mover la nueva. Guarda una copia
 * oculta al lado y la devuelve a su sitio si algo sale mal; la copia solo se
 * borra cuando hay otro ejemplar bueno.
 */
export const installKeepingAppImage = (
  appImage: string,
  install: () => InstallAttempt,
): void => {
  const backup = join(
    dirname(appImage),
    `.${basename(appImage)}.respaldo-${process.pid}-${Date.now()}`,
  );
  let mode: number;
  try {
    mode = statSync(appImage).mode & 0o7777;
    try {
      linkSync(appImage, backup);
    } catch {
      copyFileSync(appImage, backup, constants.COPYFILE_EXCL);
    }
  } catch {
    rmSync(backup, { force: true });
    throw new UpdateError('install', 'No se pudo respaldar la AppImage');
  }

  let attempt: InstallAttempt | undefined;
  try {
    attempt = install();
  } catch {
    attempt = undefined;
  }

  if (attempt && !attempt.failed && isUsable(attempt.destination)) {
    rmSync(backup, { force: true });
    return;
  }

  chmodSync(backup, mode);
  // Si nadie llegó a tocarla, ambos nombres son el mismo archivo y rename() no
  // haría nada: basta con quitar la copia.
  if (sameFile(appImage, backup)) rmSync(backup);
  else renameSync(backup, appImage);
  throw new UpdateError('install');
};

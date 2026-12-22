import { dirname } from 'node:path';

import { resolveAppBundle } from './mac-files';

import type { UpdateKind } from './types';

export interface KindEnvironment {
  platform: string;
  isPackaged: boolean;
  execPath: string;
  /** process.env.APPIMAGE */
  appImage?: string;
  /** process.env.APPDIR */
  appDir?: string;
  /** Contenido de resources/package-type */
  packageType?: string;
  isWritable: (path: string) => boolean;
}

/** Cómo se puede reemplazar esta instalación; ante la duda, a mano. */
export const detectKind = ({
  platform,
  isPackaged,
  execPath,
  appImage,
  appDir,
  packageType,
  isWritable,
}: KindEnvironment): UpdateKind => {
  if (!isPackaged) return 'manual';
  const replaceable = (path: string) =>
    isWritable(path) && isWritable(dirname(path));

  if (platform === 'darwin') {
    const bundle = resolveAppBundle(execPath);
    return bundle && replaceable(bundle) ? 'mac' : 'manual';
  }
  if (platform !== 'linux') return 'manual';

  // APPIMAGE se hereda (por ejemplo, desde una terminal que sea AppImage):
  // solo vale si este ejecutable vive dentro de su APPDIR.
  if (appImage && (!appDir || execPath.startsWith(`${appDir}/`))) {
    return replaceable(appImage) ? 'appimage' : 'manual';
  }
  // electron-builder puede colar package-type en el tar.gz; los paquetes del
  // sistema se instalan en /opt.
  const type = packageType?.trim();
  if ((type === 'deb' || type === 'rpm') && execPath.startsWith('/opt/')) {
    return type;
  }
  return 'manual';
};

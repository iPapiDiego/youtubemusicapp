// electron-builder: ningún paquete de macOS o Linux x64 sale sin su FFmpeg.
import path from 'node:path';

import { checkFfmpeg } from './check-ffmpeg.mjs';

// Valores de `Arch` de builder-util.
const ARCH = { 1: 'x64', 3: 'arm64' };

export default async function afterPack(context) {
  const { appOutDir, electronPlatformName, packager } = context;
  const arch = ARCH[context.arch];
  const os = { darwin: 'mac', linux: 'linux' }[electronPlatformName];
  if (!os || (os === 'linux' && arch !== 'x64')) {
    console.warn(
      `  • sin FFmpeg propio para ${electronPlatformName}: WMA, ALAC, AIFF y APE no sonarán`,
    );
    return;
  }
  const resources =
    os === 'mac'
      ? path.join(
          appOutDir,
          `${packager.appInfo.productFilename}.app`,
          'Contents',
          'Resources',
        )
      : path.join(appOutDir, 'resources');
  await checkFfmpeg(path.join(resources, 'ffmpeg', 'ffmpeg'), os, arch);
}

import path from 'node:path';

export interface FfmpegPathInput {
  isPackaged: boolean;
  env: Record<string, string | undefined>;
  resourcesPath: string;
  appPath: string;
  platform: string;
  arch: string;
}

export interface FfmpegPathModule {
  resolveFfmpeg: (input: FfmpegPathInput) => string;
}

/**
 * La app empaquetada solo usa el FFmpeg que lleva dentro. En desarrollo vale
 * `GLASSY_FFMPEG_PATH` o el compilado por `scripts/build-ffmpeg.sh`.
 */
export const resolveFfmpeg = ({
  isPackaged,
  env,
  resourcesPath,
  appPath,
  platform,
  arch,
}: FfmpegPathInput): string => {
  if (isPackaged) return path.join(resourcesPath, 'ffmpeg', 'ffmpeg');
  const os = platform === 'darwin' ? 'mac' : platform;
  return (
    env.GLASSY_FFMPEG_PATH ||
    path.join(appPath, 'vendor', 'ffmpeg', `${os}-${arch}`, 'ffmpeg')
  );
};

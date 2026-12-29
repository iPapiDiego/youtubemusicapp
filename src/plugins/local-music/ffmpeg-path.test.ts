import path from 'node:path';

import { expect, test } from '@playwright/test';

import { load } from './test-fixtures';

import type { FfmpegPathModule } from './ffmpeg-path';

const base = {
  env: { GLASSY_FFMPEG_PATH: '/otro/ffmpeg' },
  resourcesPath: '/app/Resources',
  appPath: '/repo',
  platform: 'darwin',
  arch: 'arm64',
};

test('F4: la variable de entorno solo vale en desarrollo', async () => {
  const { resolveFfmpeg } = await load<FfmpegPathModule>('ffmpeg-path');
  expect(resolveFfmpeg({ ...base, isPackaged: false })).toBe('/otro/ffmpeg');
  expect(resolveFfmpeg({ ...base, isPackaged: true })).toBe(
    path.join('/app/Resources', 'ffmpeg', 'ffmpeg'),
  );
  expect(resolveFfmpeg({ ...base, env: {}, isPackaged: false })).toBe(
    path.join('/repo', 'vendor', 'ffmpeg', 'mac-arm64', 'ffmpeg'),
  );
});

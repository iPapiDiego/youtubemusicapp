import path from 'node:path';

export const LEGACY_USER_DATA_DIR_NAME = 'Glassy Music';

export const hasUserDataDirSwitch = (argv: readonly string[]) =>
  argv.some(
    (arg) => arg === '--user-data-dir' || arg.startsWith('--user-data-dir='),
  );

export const resolveUserDataPath = (
  appDataDir: string,
  argv: readonly string[],
): string | null =>
  hasUserDataDirSwitch(argv)
    ? null
    : path.join(appDataDir, LEGACY_USER_DATA_DIR_NAME);

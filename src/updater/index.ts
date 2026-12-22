import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { app, powerMonitor, shell } from 'electron';

import * as config from '@/config';
import { isRestartRequested } from '@/providers/app-controls';
import { isTesting } from '@/utils/testing';

import { createBackend, RELEASES_URL } from './backends';
import { createUpdateController, describeError } from './controller';
import { removeOrphanTempDirs } from './temp';

export type {
  UpdateState,
  UpdateStatus,
  UpdateErrorCode,
  UpdateStep,
} from './types';

const backend = createBackend();

// Importarlo no toca la red: electron-updater se crea en la primera búsqueda.
export const updater = createUpdateController({
  currentVersion: app.getVersion(),
  backend,
  settings: {
    getAutoInstall: () => config.get('options.autoInstallUpdates') === true,
    setAutoInstall: (value) => config.set('options.autoInstallUpdates', value),
    getStartupCheck: () => config.get('options.autoUpdates') !== false,
    setStartupCheck: (value) => config.set('options.autoUpdates', value),
  },
  openReleasePage: () => shell.openExternal(`${RELEASES_URL}/latest`),
  logger: {
    warn: (message) => console.warn(`[updater] ${message}`),
  },
});

// Tiempo máximo que el cierre espera a la instalación automática.
const QUIT_INSTALL_TIMEOUT = 90_000;

/** install-linux.sh compara con este archivo: debe decir la versión actual. */
const syncAppImageVersionFile = () => {
  if (updater.kind !== 'appimage') return;
  const file = join(
    process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'),
    'youtube-music',
    'appimage-version',
  );
  try {
    if (
      existsSync(file) &&
      readFileSync(file, 'utf8').trim() !== app.getVersion()
    ) {
      writeFileSync(file, `${app.getVersion()}\n`);
    }
  } catch (error) {
    console.warn(
      `[updater] No se pudo actualizar appimage-version: ${describeError(error)}`,
    );
  }
};

/** Llamar una vez, con la app lista. */
export const setupUpdaterLifecycle = () => {
  if (isTesting()) return;
  syncAppImageVersionFile();
  // En segundo plano: el arranque no espera.
  removeOrphanTempDirs(app.getPath('temp')).catch((error: unknown) => {
    console.warn(
      `[updater] No se pudieron limpiar temporales: ${describeError(error)}`,
    );
  });
  // 'quit' llega cuando ya no habrá instalación al cerrar.
  app.on('quit', () => backend.removeTempOnQuit());

  let systemShutdown = false;
  powerMonitor.on('shutdown', () => {
    systemShutdown = true;
  });

  let phase: 'idle' | 'installing' | 'done' = 'idle';
  app.on('will-quit', (event) => {
    if (phase === 'done') return;
    if (phase === 'installing') {
      event.preventDefault();
      return;
    }

    const { status, autoInstall } = updater.getState();
    // 'installing' significa que el cierre lo provoca install().
    if (
      systemShutdown ||
      isRestartRequested() ||
      status !== 'ready' ||
      !autoInstall ||
      (updater.kind !== 'mac' && updater.kind !== 'appimage')
    ) {
      return;
    }

    event.preventDefault();
    phase = 'installing';
    let timeout: NodeJS.Timeout | undefined;
    Promise.race([
      updater.installOnQuit(),
      new Promise((resolve) => {
        timeout = setTimeout(resolve, QUIT_INSTALL_TIMEOUT);
      }),
    ]).finally(() => {
      clearTimeout(timeout);
      phase = 'done';
      app.quit();
    });
  });
};

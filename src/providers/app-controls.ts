import path from 'node:path';

import { app, BrowserWindow } from 'electron';

import * as config from '@/config';
import { ipcMain } from '@/security/main-ipc';
import { isAllowedMainNavigation } from '@/security/policy';

export const restart = () => restartInternal();

let restartRequested = false;
/** El actualizador no instala al cerrar si el cierre es un reinicio. */
export const isRestartRequested = () => restartRequested;

export const setupAppControls = () => {
  ipcMain.on('peard:restart', restart);
  ipcMain.handle('peard:get-downloads-folder', () => app.getPath('downloads'));
  ipcMain.on('peard:reload', ({ sender }) => {
    const savedUrl = config.get('url');
    const url = isAllowedMainNavigation(savedUrl) ? savedUrl : config.defaultConfig.url;
    sender.loadURL(url).catch(() => console.warn('[Navigation] Retry failed'));
  });
  ipcMain.handle('peard:get-path', (_, ...args: string[]) =>
    path.join(...args),
  );
};

function restartInternal() {
  restartRequested = true;
  app.relaunch({ execPath: process.env.PORTABLE_EXECUTABLE_FILE });
  // ExecPath will be undefined if not running portable app, resulting in default behavior
  app.quit();
}

function sendToFrontInternal(channel: string, ...args: unknown[]) {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(channel, ...args);
  }
}

export const sendToFront =
  process.type === 'browser'
    ? sendToFrontInternal
    : () => {
        console.error('sendToFront called from renderer');
      };

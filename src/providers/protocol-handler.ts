import path from 'node:path';

import { app, type BrowserWindow } from 'electron';
import is from 'electron-is';

import { t } from '@/i18n';
import { ipcMain } from '@/security/main-ipc';
import { LoggerPrefix } from '@/utils';

import { APP_PROTOCOL, createProtocolInbox } from './protocol-link';
import { getSongControls } from './song-controls';

export { APP_PROTOCOL };

let protocolHandler: ((cmd: string, ...args: string[]) => void) | undefined;

const inbox = createProtocolInbox();

/** Entrega el enlace, o lo guarda hasta que el reproductor esté listo. */
export function receiveProtocolLink(uri: string) {
  inbox.receive(uri);
}

export function setupProtocolHandler(win: BrowserWindow) {
  if (process.defaultApp && process.argv.length >= 2) {
    app.setAsDefaultProtocolClient(APP_PROTOCOL, process.execPath, [
      path.resolve(process.argv[1]),
    ]);
  } else {
    app.setAsDefaultProtocolClient(APP_PROTOCOL);
  }

  const songControls = getSongControls(win);

  // Un plugin puede haber puesto ya el suyo con changeProtocolHandler.
  protocolHandler ??= ((cmd: keyof typeof songControls, ...args) => {
    if (Object.keys(songControls).includes(cmd)) {
      // @ts-expect-error: cmd is a key of songControls
      songControls[cmd](...args);
    }
  }) as (cmd: string, ...args: string[]) => void;

  ipcMain.on('peard:player-api-loaded', () => {
    inbox.ready((command, ...args) => {
      if (is.dev()) {
        console.debug(
          LoggerPrefix,
          t('main.console.second-instance.receive-command', { command }),
        );
      }
      handleProtocol(command, ...args);
    });
  });
  // Página nueva (recarga incluida): se espera a que su reproductor avise.
  win.webContents.on('did-navigate', () => inbox.hold());
}

export function handleProtocol(cmd: string, ...args: string[]) {
  protocolHandler?.(cmd, ...args);
}

export function changeProtocolHandler(
  f: (cmd: string, ...args: string[]) => void,
) {
  protocolHandler = f;
}

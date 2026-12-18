import path from 'node:path';

import { app, type BrowserWindow } from 'electron';

import { LYRICS_API_ORIGIN, shouldPreconnect } from '@/utils/lyrics-preconnect';

import { isMainWindowHidden } from './main-window-visibility';
import { registerCallback, SongInfoEvent } from './song-info';

const lyricsExtensionDir = (): string => {
  const basePath = app.isPackaged
    ? process.resourcesPath
    : path.join(__dirname, '../../');
  return path.resolve(basePath, 'extensions', 'bl-dev');
};

export const setupLyricsPreconnect = (win: BrowserWindow): void => {
  const mainSession = win.webContents.session;
  const extensionPath = lyricsExtensionDir();
  let lastPreconnectAt: number | null = null;

  const isLyricsExtensionLoaded = (): boolean =>
    mainSession
      .getAllExtensions()
      .some((extension) => path.resolve(extension.path) === extensionPath);

  const maybePreconnect = (): void => {
    if (win.isDestroyed() || win.webContents.isDestroyed()) return;
    const now = Date.now();
    if (
      !shouldPreconnect(
        now,
        lastPreconnectAt,
        isMainWindowHidden(),
        isLyricsExtensionLoaded(),
      )
    ) {
      return;
    }
    lastPreconnectAt = now;
    mainSession.preconnect({ url: LYRICS_API_ORIGIN, numSockets: 1 });
  };

  win.webContents.once('did-finish-load', maybePreconnect);

  registerCallback((_songInfo, event) => {
    if (event === SongInfoEvent.VideoSrcChanged) {
      maybePreconnect();
    }
  });
};

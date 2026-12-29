import path from 'node:path';

import { app, dialog, type BrowserWindow } from 'electron';

import { setLocalPlayback } from '@/providers/local-playback';

import {
  LOCAL_CHANGED,
  LOCAL_CHOOSE,
  LOCAL_LISTS,
  LOCAL_PAGE,
  LOCAL_PLAYBACK,
  LOCAL_REMOVE,
  LOCAL_SCAN,
  LOCAL_STATE,
  LOCAL_WANTED,
} from './channels';
import { createDecoder, type Decoder } from './decoder';
import { resolveFfmpeg } from './ffmpeg-path';
import { createLifecycle } from './lifecycle';
import { createLimitedProtocol } from './limited-protocol';
import { LocalMusicService } from './service';

import type { LocalLibraryQuery } from './types';
import type { BackendContext } from '@/types/contexts';
import type { PluginConfig } from '@/types/plugins';

let service: LocalMusicService | undefined;
let protocolHandler: ReturnType<typeof createLimitedProtocol> | undefined;
let focusWindow: BrowserWindow | undefined;
let registeredProtocol: Electron.Protocol | undefined;
let decoder: Decoder | undefined;
// Al salir: sin procesos de FFmpeg vivos ni temporales.
const onQuit = () => decoder?.destroySync();
const onNavigate = () => {
  setLocalPlayback(null);
  decoder?.clear().catch(() => undefined);
};
const onFocus = () => {
  service?.checkAvailability().catch(() => undefined);
};

const parseWanted = (value: unknown): string[] | undefined =>
  Array.isArray(value) &&
  value.length <= 2 &&
  value.every(
    (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(id),
  )
    ? (value as string[])
    : undefined;

const lifecycle = createLifecycle(
  async ({ ipc, window }: BackendContext<PluginConfig>) => {
    if (service || protocolHandler || registeredProtocol)
      throw new Error('Local music already active');
    const next = new LocalMusicService({
      dataDir: app.getPath('userData'),
      workerPath: path.join(import.meta.dirname, 'local-music-scanner.js'),
      choose: async () => {
        const result = await dialog.showOpenDialog(window, {
          properties: ['openDirectory'],
        });
        return result.canceled ? undefined : result.filePaths[0];
      },
      notify: (state) => {
        if (!window.isDestroyed()) ipc.send(LOCAL_CHANGED, state);
      },
    });
    service = next;
    const audio = createDecoder({
      binary: resolveFfmpeg({
        isPackaged: app.isPackaged,
        env: process.env,
        resourcesPath: process.resourcesPath,
        appPath: app.getAppPath(),
        platform: process.platform,
        arch: process.arch,
      }),
      dir: path.join(app.getPath('userData'), 'local-music-decoded'),
    });
    decoder = audio;
    app.on('will-quit', onQuit);
    const handler = createLimitedProtocol(
      (id) => next.resolve(id),
      undefined,
      audio,
    );
    protocolHandler = handler;
    let registered = false;
    try {
      const targetProtocol = window.webContents.session.protocol;
      targetProtocol.handle('glassy-local', handler.handle);
      registeredProtocol = targetProtocol;
      registered = true;
      focusWindow = window;
      window.on('focus', onFocus);
      // Recargar la página deja de sonar lo local.
      window.webContents.on('did-navigate', onNavigate);
      ipc.on(LOCAL_PLAYBACK, (song: unknown) => setLocalPlayback(song));
      ipc.on(LOCAL_WANTED, (value: unknown) => {
        const ids = parseWanted(value);
        if (!ids) return;
        const prepare = async () => {
          await audio.retain(ids);
          for (const id of ids) {
            const source = await next.resolve(id);
            if (source) audio.prepare(id, source).catch(() => undefined);
          }
        };
        prepare().catch(() => undefined);
      });
      const safe =
        <T extends unknown[], R>(fn: (...args: T) => R) =>
        async (...args: T): Promise<Awaited<R>> => {
          try {
            return await fn(...args);
          } catch {
            throw new Error('Local music unavailable');
          }
        };
      ipc.handle(
        LOCAL_CHOOSE,
        safe(() => next.chooseFolder()),
      );
      ipc.handle(
        LOCAL_REMOVE,
        safe(async (id: string) => {
          const existed = next
            .state()
            .folders.some((folder) => folder.id === id);
          try {
            return await next.removeFolder(id);
          } finally {
            if (existed) {
              await audio.clear();
              await handler.cancelActive();
            }
          }
        }),
      );
      ipc.handle(
        LOCAL_SCAN,
        safe(() => next.rescan(true)),
      );
      ipc.handle(
        LOCAL_PAGE,
        safe((query?: LocalLibraryQuery) => next.page(query)),
      );
      ipc.handle(
        LOCAL_LISTS,
        safe(() => next.lists()),
      );
      ipc.handle(
        LOCAL_STATE,
        safe(() => next.state()),
      );
      await next.start();
    } catch {
      if (!window.isDestroyed())
        window.webContents?.off('did-navigate', onNavigate);
      window.off('focus', onFocus);
      if (registered) registeredProtocol?.unhandle('glassy-local');
      registeredProtocol = undefined;
      focusWindow = undefined;
      protocolHandler = undefined;
      service = undefined;
      app.off('will-quit', onQuit);
      decoder = undefined;
      await audio.stop();
      await handler.stop();
      await next.stop();
      throw new Error('Local music unavailable');
    }
  },
  async () => {
    setLocalPlayback(null);
    if (focusWindow && !focusWindow.isDestroyed())
      focusWindow.webContents.off('did-navigate', onNavigate);
    focusWindow?.off('focus', onFocus);
    focusWindow = undefined;
    registeredProtocol?.unhandle('glassy-local');
    registeredProtocol = undefined;
    app.off('will-quit', onQuit);
    // Primero el decodificador: hay peticiones esperando a FFmpeg.
    await decoder?.stop();
    decoder = undefined;
    await protocolHandler?.stop();
    protocolHandler = undefined;
    await service?.stop();
    service = undefined;
  },
);

export const backend = {
  start: (context: BackendContext<PluginConfig>) => lifecycle.start(context),
  stop: () => lifecycle.stop(),
};

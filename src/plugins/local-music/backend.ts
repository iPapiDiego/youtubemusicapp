import path from 'node:path';

import { app, dialog, type BrowserWindow } from 'electron';

import { setLocalPlayback } from '@/providers/local-playback';

import {
  LOCAL_CHANGED,
  LOCAL_CHOOSE,
  LOCAL_PAGE,
  LOCAL_PLAYBACK,
  LOCAL_REMOVE,
  LOCAL_SCAN,
  LOCAL_STATE,
} from './channels';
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
const onNavigate = () => setLocalPlayback(null);
const onFocus = () => {
  service?.checkAvailability().catch(() => undefined);
};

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
    const handler = createLimitedProtocol((id) => next.resolve(id));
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
            if (existed) await handler.cancelActive();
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

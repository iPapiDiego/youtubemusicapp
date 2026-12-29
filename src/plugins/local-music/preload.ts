import { contextBridge, ipcRenderer } from 'electron';

import { validLocalMusicInvoke } from '@/security/local-music-ipc';

import {
  LOCAL_CHANGED,
  LOCAL_CHOOSE,
  LOCAL_LISTS,
  LOCAL_PAGE,
  LOCAL_REMOVE,
  LOCAL_SCAN,
  LOCAL_STATE,
} from './channels';

import type {
  LocalLibraryPage,
  LocalLibraryQuery,
  LocalLibraryState,
  LocalList,
  LocalMusicApi,
} from './types';

let exposed = false;
let active = false;
const subscriptions = new Set<
  (event: Electron.IpcRendererEvent, state: LocalLibraryState) => void
>();
export const preload = {
  start() {
    active = true;
    if (exposed) return;
    const invoke = <T>(channel: string, ...args: unknown[]): Promise<T> => {
      if (!active) return Promise.reject(new Error('Local music is disabled'));
      if (!validLocalMusicInvoke(channel, args))
        return Promise.reject(new Error('Invalid IPC arguments'));
      return ipcRenderer.invoke(channel, ...args) as Promise<T>;
    };
    const api: LocalMusicApi = {
      chooseFolder: () => invoke<LocalLibraryState>(LOCAL_CHOOSE),
      removeFolder: (id: string) => invoke<LocalLibraryState>(LOCAL_REMOVE, id),
      rescan: () => invoke<LocalLibraryState>(LOCAL_SCAN),
      page: (query?: LocalLibraryQuery) =>
        query === undefined
          ? invoke<LocalLibraryPage>(LOCAL_PAGE)
          : invoke<LocalLibraryPage>(LOCAL_PAGE, query),
      state: () => invoke<LocalLibraryState>(LOCAL_STATE),
      lists: () => invoke<LocalList[]>(LOCAL_LISTS),
      subscribe: (listener) => {
        if (!active) throw new Error('Local music is disabled');
        const handler = (
          _event: Electron.IpcRendererEvent,
          state: LocalLibraryState,
        ) => listener(state);
        subscriptions.add(handler);
        ipcRenderer.on(LOCAL_CHANGED, handler);
        return () => {
          subscriptions.delete(handler);
          ipcRenderer.off(LOCAL_CHANGED, handler);
        };
      },
    };
    contextBridge.exposeInMainWorld('localMusic', Object.freeze(api));
    exposed = true;
  },
  stop() {
    active = false;
    for (const handler of subscriptions)
      ipcRenderer.off(LOCAL_CHANGED, handler);
    subscriptions.clear();
  },
};

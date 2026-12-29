import {
  ipcMain as electronIpcMain,
  type IpcMain,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type WebContents,
} from 'electron';

import { validLocalMusicInvoke } from './local-music-ipc';
import { isTrustedIpcSenderUrl } from './policy';

const mainWindows = new WeakSet<WebContents>();
const localDocuments = new WeakMap<
  WebContents,
  Map<string, ReadonlySet<string>>
>();

export function trustMainWindowIpc(contents: WebContents) {
  mainWindows.add(contents);
}

export function trustLocalDocumentIpc(
  contents: WebContents,
  url: string,
  channels: readonly string[],
) {
  const documents = localDocuments.get(contents) ?? new Map();
  documents.set(new URL(url).href, new Set(channels));
  localDocuments.set(contents, documents);
}

function isTrusted(event: IpcMainEvent | IpcMainInvokeEvent, channel: string) {
  if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame) {
    return false;
  }

  const url = event.senderFrame.url;
  if (mainWindows.has(event.sender) && isTrustedIpcSenderUrl(url)) return true;
  if (!url) return false;

  const documents = localDocuments.get(event.sender);
  for (const [document, channels] of documents ?? []) {
    if (channels.has(channel) && isTrustedIpcSenderUrl(url, document)) {
      return true;
    }
  }

  return false;
}

export const ipcMain = {
  handle(channel: string, listener: Parameters<IpcMain['handle']>[1]) {
    electronIpcMain.handle(channel, (event, ...args: unknown[]) => {
      if (!isTrusted(event, channel)) throw new Error('Untrusted IPC sender');
      if (!validLocalMusicInvoke(channel, args))
        throw new Error('Invalid IPC arguments');
      const result: unknown = listener(event, ...args);
      return result;
    });
  },
  on(channel: string, listener: Parameters<IpcMain['on']>[1]) {
    const wrapped = (event: IpcMainEvent, ...args: unknown[]) => {
      if (isTrusted(event, channel)) {
        listener(event, ...args);
      } else if ('returnValue' in event) {
        event.returnValue = null;
      }
    };
    electronIpcMain.on(channel, wrapped);
    return () => {
      electronIpcMain.removeListener(channel, wrapped);
    };
  },
  once(channel: string, listener: Parameters<IpcMain['once']>[1]) {
    // Keep waiting after an untrusted event; removeAllListeners also removes
    // this wrapper when its owner cancels the pending request.
    const wrapped = (event: IpcMainEvent, ...args: unknown[]) => {
      if (!isTrusted(event, channel)) return;
      electronIpcMain.removeListener(channel, wrapped);
      listener(event, ...args);
    };
    electronIpcMain.on(channel, wrapped);
  },
  removeHandler: (channel: string) => electronIpcMain.removeHandler(channel),
  removeAllListeners: (channel: string) =>
    electronIpcMain.removeAllListeners(channel),
};

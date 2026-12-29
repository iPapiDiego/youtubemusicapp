import { contextBridge, ipcRenderer } from 'electron';

import { validLocalMusicInvoke } from './local-music-ipc';
import { isAllowedRendererChannel } from './policy';

type Listener = (event: Record<string, never>, ...args: unknown[]) => void;

function checkChannel(
  channel: string,
  operation: 'send' | 'invoke' | 'receive',
) {
  if (!isAllowedRendererChannel(channel, operation)) {
    throw new Error('IPC channel is not available to the renderer');
  }
}

const transport = {
  subscribe(channel: string, deliver: (...args: unknown[]) => void) {
    checkChannel(channel, 'receive');
    const forward = (_event: unknown, ...args: unknown[]) => deliver(...args);
    ipcRenderer.on(channel, forward);
    return () => {
      ipcRenderer.off(channel, forward);
    };
  },
  send: (channel: string, ...args: unknown[]) => {
    checkChannel(channel, 'send');
    ipcRenderer.send(channel, ...args);
  },
  invoke: async (channel: string, ...args: unknown[]): Promise<unknown> => {
    checkChannel(channel, 'invoke');
    if (!validLocalMusicInvoke(channel, args))
      throw new Error('Invalid IPC arguments');
    return ipcRenderer.invoke(channel, ...args);
  },
};

function installBridge(ipc: typeof transport) {
  interface Subscription {
    listener: Listener;
    dispose: () => void;
  }

  // Keep callback identities in the main world. Electron proxies functions
  // anew each time they cross into the preload's isolated world.
  const subscriptions = new Map<string, Set<Subscription>>();

  function remove(channel: string, subscription: Subscription) {
    subscription.dispose();
    const entries = subscriptions.get(channel);
    entries?.delete(subscription);
    if (!entries?.size) subscriptions.delete(channel);
  }

  function subscribe(channel: string, listener: Listener, once: boolean) {
    const subscription: Subscription = {
      listener,
      dispose: ipc.subscribe(channel, (...args) => {
        if (once) remove(channel, subscription);
        listener({}, ...args);
      }),
    };
    const entries = subscriptions.get(channel) ?? new Set<Subscription>();
    entries.add(subscription);
    subscriptions.set(channel, entries);
  }

  function removeListener(channel: string, listener: Listener) {
    const entries = subscriptions.get(channel);
    const subscription =
      entries &&
      Array.from(entries)
        .reverse()
        .find((entry) => entry.listener === listener);
    if (subscription) remove(channel, subscription);
  }

  Object.defineProperty(window, 'ipcRenderer', {
    value: Object.freeze({
      on: (channel: string, listener: Listener) =>
        subscribe(channel, listener, false),
      once: (channel: string, listener: Listener) =>
        subscribe(channel, listener, true),
      off: removeListener,
      removeListener,
      removeAllListeners(channel: string) {
        for (const subscription of subscriptions.get(channel) ?? []) {
          remove(channel, subscription);
        }
      },
      send: ipc.send,
      invoke: ipc.invoke,
    }),
  });
}

export function exposeRendererIpcBridge() {
  contextBridge.executeInMainWorld({ func: installBridge, args: [transport] });
}

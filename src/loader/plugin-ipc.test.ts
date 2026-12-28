import { expect, test } from '@playwright/test';

import { canUnloadBackend, createPluginIpcRegistry } from './plugin-ipc';

type Listener = (...args: unknown[]) => unknown;

/** Imita ipcMain: handle no admite duplicados y on acumula listeners. */
const fakeIpc = () => {
  const handlers = new Map<string, Listener>();
  const listeners = new Map<string, Set<Listener>>();
  const count = (channel: string) => listeners.get(channel)?.size ?? 0;
  return {
    handlers,
    count,
    ipc: {
      handle(channel: string, listener: Listener) {
        if (handlers.has(channel)) throw new Error('duplicate handler');
        handlers.set(channel, listener);
      },
      on(channel: string, listener: Listener) {
        const set = listeners.get(channel) ?? new Set<Listener>();
        listeners.set(channel, set.add(listener));
        return () => {
          set.delete(listener);
        };
      },
      removeHandler(channel: string) {
        handlers.delete(channel);
      },
    },
  };
};

const noop = () => {};

test('activar, desactivar y activar deja un registro de cada cosa', () => {
  const { ipc, handlers, count } = fakeIpc();
  const registry = createPluginIpcRegistry(ipc);
  const enable = () => {
    registry.forPlugin('a').handle('ask', noop);
    registry.forPlugin('a').on('tick', noop);
  };

  enable();
  registry.dispose('a');
  expect(handlers.size).toBe(0);
  expect(count('tick')).toBe(0);

  enable();
  expect(handlers.size).toBe(1);
  expect(count('tick')).toBe(1);
});

test('no toca listeners ni handlers ajenos', () => {
  const { ipc, handlers, count } = fakeIpc();
  const registry = createPluginIpcRegistry(ipc);
  ipc.on('tick', noop);
  registry.forPlugin('a').on('tick', () => {});
  registry.forPlugin('b').on('tick', () => {});
  registry.forPlugin('a').handle('ask', noop);
  registry.forPlugin('a').removeHandler('ask');
  registry.forPlugin('b').handle('ask', noop);

  registry.dispose('a');

  expect(count('tick')).toBe(2);
  expect(handlers.has('ask')).toBe(true);
});

test('un arranque fallido solo deshace lo que registró ese intento', () => {
  const { ipc, handlers, count } = fakeIpc();
  const registry = createPluginIpcRegistry(ipc);
  const plugin = registry.forPlugin('a');
  plugin.handle('ask', noop);
  plugin.on('tick', () => {});

  const rollback = registry.mark('a');
  plugin.on('tick', () => {});
  expect(() => plugin.handle('ask', noop)).toThrow();
  rollback();

  expect(handlers.has('ask')).toBe(true);
  expect(count('tick')).toBe(1);
});

test('un backend función se puede desactivar si no requiere reinicio', () => {
  const backend = () => {};
  expect(canUnloadBackend(false, { backend, restartNeeded: false })).toBe(true);
  expect(canUnloadBackend(false, { backend, restartNeeded: true })).toBe(false);
  expect(canUnloadBackend(false, { backend: {} })).toBe(false);
  expect(canUnloadBackend(true, { backend: {} })).toBe(true);
  expect(canUnloadBackend(null, { backend: {} })).toBe(true);
  expect(canUnloadBackend(null, {})).toBe(false);
});

import { expect, test } from '@playwright/test';

import { createPresenceLifecycle } from './presence-lifecycle';

test('con un IPC desmontable, reactivar deja un solo listener vivo', () => {
  const listeners = new Set<() => void>();
  const lifecycle = createPresenceLifecycle();
  const start = () =>
    lifecycle.start({
      service: {
        connect: () => {},
        isConnected: () => false,
        updateActivity: () => {},
        cleanup: () => {},
      },
      enabled: false,
      showErrorDialog: false,
      songs: { register: () => {}, unregister: () => {}, current: () => null },
      app: { on: () => {}, off: () => {} },
      ipc: {
        on: (_, listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        send: () => {},
      },
    });

  start();
  lifecycle.stop();
  expect(listeners.size).toBe(0);
  start();
  start();
  expect(listeners.size).toBe(1);
});

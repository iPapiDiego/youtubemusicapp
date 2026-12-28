import { expect, test } from '@playwright/test';

import { createPresenceLifecycle } from './presence-lifecycle';

import type { SongInfo, SongInfoCallback } from '@/providers/song-info';

const song = { videoId: 'a', title: 'T', artist: 'A' } as SongInfo;

const setup = (currentSong: SongInfo | null = null) => {
  const callbacks = new Set<SongInfoCallback>();
  const quitListeners = new Set<() => void>();
  const ipcListeners: (() => void)[] = [];
  const sent: string[] = [];
  const services: ReturnType<typeof createService>[] = [];

  const createService = () => ({
    connects: 0,
    cleanups: 0,
    updates: [] as SongInfo[],
    songSource: undefined as (() => SongInfo | null) | undefined,
    connect() {
      this.connects++;
    },
    isConnected: () => true,
    updateActivity(info: SongInfo) {
      this.updates.push(info);
    },
    cleanup() {
      this.cleanups++;
    },
  });

  const lifecycle = createPresenceLifecycle();
  const start = () => {
    const service = createService();
    services.push(service);
    lifecycle.start({
      service,
      enabled: true,
      showErrorDialog: false,
      songs: {
        register: (callback) => callbacks.add(callback),
        unregister: (callback) => callbacks.delete(callback),
        current: () => currentSong,
      },
      app: {
        on: (_, listener) => quitListeners.add(listener),
        off: (_, listener) => quitListeners.delete(listener),
      },
      ipc: {
        on: (_, listener) => ipcListeners.push(listener),
        send: (channel) => sent.push(channel),
      },
    });
    return service;
  };

  return {
    lifecycle,
    start,
    callbacks,
    quitListeners,
    ipcListeners,
    sent,
  };
};

test('activado en caliente conecta y publica', () => {
  const { start, callbacks } = setup();
  const service = start();

  expect(service.connects).toBe(1);
  for (const callback of callbacks) {
    callback(song, 'peard:video-src-changed' as never);
  }
  expect(service.updates).toEqual([song]);
});

test('desactivar y reactivar no duplica callbacks ni listeners', () => {
  const { lifecycle, start, callbacks, quitListeners, ipcListeners } = setup();
  const first = start();
  lifecycle.stop();
  expect(first.cleanups).toBe(1);
  expect(callbacks.size).toBe(0);
  expect(quitListeners.size).toBe(0);

  start();
  start();
  expect(callbacks.size).toBe(1);
  expect(quitListeners.size).toBe(1);
  expect(ipcListeners).toHaveLength(1);
});

test('activado con una canción en curso la ofrece al servicio', () => {
  const { start, sent } = setup(song);
  const service = start();

  expect(service.songSource?.()).toBe(song);
  expect(sent).toEqual(['peard:setup-time-changed-listener']);
});

import { TIME_UPDATE_DEBOUNCE_MS } from './constants';
import { isSeek } from './utils';

import type { SongInfo, SongInfoCallback } from '@/providers/song-info';

// Mismo valor que SongInfoEvent.TimeChanged; importarlo arrastraría Electron.
const TIME_CHANGED = 'peard:time-changed';
const SETUP_TIME_LISTENER = 'peard:setup-time-changed-listener';

export interface PresenceService {
  songSource?: () => SongInfo | null;
  connect(showErrorDialog: boolean): void;
  isConnected(): boolean;
  updateActivity(songInfo: SongInfo): void;
  clearActivity?(): void;
  cleanup(): void;
}

export interface PresenceDeps {
  service: PresenceService;
  enabled: boolean;
  showErrorDialog: boolean;
  songs: {
    register(callback: SongInfoCallback): void;
    unregister(callback: SongInfoCallback): void;
    current: () => SongInfo | null;
  };
  /** Música local: mientras suena, sustituye a la canción de YouTube. */
  local?: {
    current: () => SongInfo | null;
    subscribe(listener: () => void): () => void;
  };
  app: {
    on(event: 'before-quit', listener: () => void): void;
    off(event: 'before-quit', listener: () => void): void;
  };
  ipc: {
    /** Puede devolver cómo quitar el listener. */
    on(channel: string, listener: () => void): unknown;
    send: (channel: string) => void;
  };
}

/**
 * Arranque y parada de la presencia de Discord. Funciona igual al abrir la app
 * que al activar el plugin con la ventana ya mostrada, y se puede repetir sin
 * acumular callbacks ni listeners.
 */
export const createPresenceLifecycle = () => {
  let teardown: (() => void) | undefined;
  // Se registra una sola vez; solo se repite si stop pudo quitar el anterior.
  let ipcRegistered = false;
  let removeIpc: unknown;
  let send: PresenceDeps['ipc']['send'] = () => {};

  const reset = () => {
    teardown?.();
    teardown = undefined;
  };

  const stop = () => {
    reset();
    if (typeof removeIpc !== 'function') return;
    (removeIpc as () => void)();
    removeIpc = undefined;
    ipcRegistered = false;
  };

  const start = (deps: PresenceDeps) => {
    reset();
    send = deps.ipc.send;
    if (!ipcRegistered) {
      ipcRegistered = true;
      removeIpc = deps.ipc.on('peard:player-api-loaded', () =>
        send(SETUP_TIME_LISTENER),
      );
    }

    const { service, songs, app, local } = deps;
    const source = () => local?.current() ?? songs.current();
    let lastTimeUpdateSent = 0;
    const onSong: SongInfoCallback = (songInfo, event) => {
      if (!service.isConnected() || local?.current()) return;

      const now = Date.now();
      if (
        (event as string) !== TIME_CHANGED ||
        now - lastTimeUpdateSent > TIME_UPDATE_DEBOUNCE_MS
      ) {
        service.updateActivity(songInfo);
        lastTimeUpdateSent = now;
      }
    };
    const onQuit = () => service.cleanup();
    let localKey = '';
    let lastLocalSent = 0;
    let seen = { elapsed: 0, at: 0, paused: true };
    let unsubscribeLocal: (() => void) | undefined;
    const onLocal = () => {
      if (!service.isConnected()) return;
      const song = local?.current();
      const key = song
        ? `${song.videoId}:${song.songDuration}:${String(song.isPaused)}`
        : '';
      const now = Date.now();
      const elapsed = song?.elapsedSeconds ?? 0;
      const expected =
        seen.elapsed + (seen.paused ? 0 : (now - seen.at) / 1000);
      const seeked = key === localKey && isSeek(expected, elapsed);
      seen = { elapsed, at: now, paused: song?.isPaused ?? true };
      if (
        key === localKey &&
        !seeked &&
        now - lastLocalSent <= TIME_UPDATE_DEBOUNCE_MS
      )
        return;
      localKey = key;
      lastLocalSent = now;
      // Al volver se restaura la de YouTube.
      const shown = song ?? songs.current();
      if (shown) service.updateActivity(shown);
      else service.clearActivity?.();
    };

    app.on('before-quit', onQuit);
    teardown = () => {
      songs.unregister(onSong);
      unsubscribeLocal?.();
      app.off('before-quit', onQuit);
      service.cleanup();
    };

    if (!deps.enabled) return;

    service.songSource = source;
    songs.register(onSong);
    unsubscribeLocal = local?.subscribe(onLocal);
    service.connect(deps.showErrorDialog);
    // Con una canción en curso el reproductor ya cargó y no volverá a avisar.
    if (songs.current()) send(SETUP_TIME_LISTENER);
  };

  return { start, stop };
};

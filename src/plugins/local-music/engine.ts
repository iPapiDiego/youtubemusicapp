import { createPlaybackOwner } from './owner';
import {
  createQueue,
  next,
  playOrder,
  previous,
  setRepeat,
  setShuffle,
} from './queue';

import type {
  LocalPlayerState,
  LocalPlayerWarning,
  LocalQueue,
  LocalTrack,
  PlaybackOwner,
  RepeatMode,
} from './types';

export const PAUSE_TIMEOUT_MS = 4000;
const RESTART_AFTER_SECONDS = 3;

export interface EngineAudio {
  src: string;
  currentTime: number;
  readonly duration: number;
  readonly paused: boolean;
  play(): Promise<void>;
  pause(): void;
  load(): void;
  removeAttribute(name: string): void;
  addEventListener(type: string, listener: () => void): void;
}

export interface EngineDeps {
  audio: EngineAudio;
  youtube: { pause: () => void; isPaused: () => boolean };
  /** Antes de cada reproducción local: grafo de audio y volumen. */
  prepare: () => void;
  /** Cambió quién suena. */
  ownerChanged: (owner: 'youtube' | 'local') => void;
  /** La pista actual y la siguiente: lo que conviene tener decodificado. */
  wanted?: (ids: string[]) => void;
  setTimer: (callback: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
}

export interface PlayOptions {
  shuffle?: boolean;
  repeat?: RepeatMode;
}

/** Reproductor local: cola, dueño y fallos. Nunca toca el <video>. */
export const createLocalEngine = (deps: EngineDeps) => {
  const { audio } = deps;
  const listeners = new Set<(state: LocalPlayerState) => void>();
  const tracks = new Map<string, LocalTrack>();
  const failed = new Set<string>();
  let queue: LocalQueue | null = null;
  // La lista pedida, ya resuelta: state() sale varias veces por segundo.
  let listed: LocalTrack[] = [];
  let ordered: LocalTrack[] = [];
  let orderedFrom: readonly string[] | null = null;
  let loaded: string | null = null;
  let waiting: unknown;
  let warning: LocalPlayerWarning | null = null;
  let owned: 'youtube' | 'local' = 'youtube';
  let owner: PlaybackOwner;

  const available = (id: string) =>
    !failed.has(id) && tracks.get(id)?.available === true;

  // Solo se rehace cuando cambia el orden, no en cada aviso.
  const playingOrder = () => {
    const order = queue ? playOrder(queue) : null;
    if (order !== orderedFrom) {
      orderedFrom = order;
      ordered = (order ?? []).flatMap((id) => tracks.get(id) ?? []);
    }
    return ordered;
  };

  const state = (): LocalPlayerState => {
    const track = queue?.currentId
      ? (tracks.get(queue.currentId) ?? null)
      : null;
    const duration =
      loaded && Number.isFinite(audio.duration) ? audio.duration : 0;
    return {
      owner: owned,
      waiting: waiting !== undefined,
      track,
      paused: owned !== 'local' || audio.paused,
      currentTime: loaded ? audio.currentTime : 0,
      duration: duration || track?.duration || 0,
      shuffle: queue?.shuffle ?? false,
      repeat: queue?.repeat ?? 'off',
      queue: listed,
      order: playingOrder(),
      warning,
    };
  };
  let announced = '';
  const announce = () => {
    const current = queue?.currentId;
    const upcoming =
      queue && current
        ? next(queue, available, { auto: true }).currentId
        : null;
    const ids = [...new Set([current, upcoming])].filter((id): id is string =>
      Boolean(id),
    );
    if (ids.join() === announced) return;
    announced = ids.join();
    deps.wanted?.(ids);
  };
  const emit = () => {
    const snapshot = state();
    for (const listener of listeners) listener(snapshot);
  };
  const setOwner = (value: 'youtube' | 'local') => {
    if (owned === value) return;
    owned = value;
    deps.ownerChanged(value);
  };
  const clearWaiting = () => {
    if (waiting === undefined) return;
    deps.clearTimer(waiting);
    waiting = undefined;
  };
  const empty = () => {
    loaded = null;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  };

  const stop = (reason: LocalPlayerWarning | null = null) => {
    clearWaiting();
    empty();
    queue = null;
    listed = [];
    orderedFrom = null;
    ordered = [];
    tracks.clear();
    failed.clear();
    warning = reason;
    owner = makeOwner();
    setOwner('youtube');
    announce();
    emit();
  };

  const fail = (id: string) => {
    if (id !== loaded || owned !== 'local' || failed.has(id)) return;
    failed.add(id);
    warning = 'skipped';
    advance(true);
  };

  const start = (id: string, restart = false) => {
    if (!queue) return;
    clearWaiting();
    // Primero el grafo: los fundidos deben existir cuando se avise del cambio.
    deps.prepare();
    setOwner('local');
    queue = { ...queue, currentId: id };
    // Antes de pedir el audio, para que se pueda preparar.
    announce();
    if (loaded !== id) {
      loaded = id;
      audio.src = `glassy-local://track/${id}`;
    } else if (restart) audio.currentTime = 0;
    audio.play().catch((error: { name?: string }) => {
      // AbortError: otra carga o una pausa la interrumpió; no es un fallo.
      if (error?.name === 'AbortError') return;
      if (error?.name === 'NotAllowedError') emit();
      else fail(id);
    });
    emit();
  };

  const advance = (auto: boolean) => {
    if (!queue) return;
    const moved = next(queue, available, { auto });
    if (moved.currentId !== null) {
      queue = moved;
      start(moved.currentId, true);
      return;
    }
    if (![...queue.ids].some(available)) {
      stop('none-playable');
      return;
    }
    // Fin de la cola: se queda parada en la última.
    audio.pause();
    emit();
  };

  const goBack = () => {
    if (!queue || queue.currentId === null) return;
    if (audio.currentTime > RESTART_AFTER_SECONDS) {
      audio.currentTime = 0;
      return;
    }
    const moved = previous(queue, available);
    if (moved.currentId === null) return;
    queue = moved;
    start(moved.currentId, true);
  };

  const seek = (seconds: number) => {
    if (!loaded || !Number.isFinite(seconds)) return;
    const end = Number.isFinite(audio.duration) ? audio.duration : seconds;
    audio.currentTime = Math.max(0, Math.min(seconds, end));
  };

  const makeOwner = () =>
    createPlaybackOwner({
      youtube: {
        play: () => {},
        next: () => {},
        previous: () => {},
        seekTo: () => {},
        pause: deps.youtube.pause,
        isPaused: deps.youtube.isPaused,
      },
      local: {
        play: (id) => {
          if (id) start(id);
          else if (queue?.currentId) start(queue.currentId);
        },
        pause: () => audio.pause(),
        next: () => advance(false),
        previous: goBack,
        seekTo: seek,
      },
    });
  owner = makeOwner();

  /** Pide el turno: pausa YouTube y, si no llega la pausa, desiste. */
  const claim = (id: string) => {
    owner.playLocal(id);
    if (owner.current() === 'local' || owned === 'local') return;
    clearWaiting();
    waiting = deps.setTimer(() => {
      waiting = undefined;
      owner.pause();
      warning = 'youtube-not-paused';
      emit();
    }, PAUSE_TIMEOUT_MS);
    emit();
  };

  audio.addEventListener('ended', () => {
    if (owned === 'local') advance(true);
  });
  audio.addEventListener('error', () => {
    if (loaded) fail(loaded);
  });
  for (const type of [
    'playing',
    'pause',
    'seeked',
    'timeupdate',
    'durationchange',
  ])
    audio.addEventListener(type, () => emit());

  const isActive = () => owned === 'local' || waiting !== undefined;

  const pause = () => {
    if (waiting !== undefined) {
      clearWaiting();
      owner.pause();
    } else if (owned === 'local') audio.pause();
    emit();
  };
  const resume = () => {
    if (!queue?.currentId) return;
    warning = null;
    if (owned === 'local') start(queue.currentId);
    else claim(queue.currentId);
  };

  return {
    state,
    isActive,
    subscribe: (listener: (value: LocalPlayerState) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Reproduce una lista en el orden dado. */
    play: (list: LocalTrack[], startId?: string, options: PlayOptions = {}) => {
      if (!list.length) return;
      const repeat = options.repeat ?? queue?.repeat ?? 'off';
      const shuffle = options.shuffle ?? queue?.shuffle ?? false;
      tracks.clear();
      failed.clear();
      for (const track of list) tracks.set(track.id, track);
      listed = [...tracks.values()];
      orderedFrom = null;
      queue = createQueue([...tracks.keys()], { startId, shuffle, repeat });
      warning = null;
      // La misma canción pedida otra vez empieza desde el principio.
      loaded = null;
      const first = available(queue.currentId!)
        ? queue.currentId
        : (queue.ids.find(available) ?? null);
      if (first === null) {
        stop('none-playable');
        return;
      }
      queue = { ...queue, currentId: first };
      claim(first);
    },
    jump: (id: string) => {
      if (!queue || !available(id)) return;
      warning = null;
      queue = { ...queue, currentId: id };
      // Ya, aunque YouTube tarde en pausar: así la pista se va preparando.
      announce();
      if (owned === 'local') start(id, true);
      else claim(id);
    },
    pause,
    resume,
    toggle: () => {
      if (waiting !== undefined || (owned === 'local' && !audio.paused))
        pause();
      else resume();
    },
    next: () => {
      warning = null;
      if (owned === 'local') advance(false);
    },
    previous: () => {
      warning = null;
      if (owned === 'local') goBack();
    },
    seekTo: (seconds: number) => {
      if (owned === 'local') seek(seconds);
    },
    seekBy: (seconds: number) => {
      if (owned === 'local') seek(audio.currentTime + seconds);
    },
    setShuffle: (value?: boolean) => {
      if (!queue) return;
      queue = setShuffle(queue, value ?? !queue.shuffle);
      announce();
      emit();
    },
    setRepeat: (mode: RepeatMode) => {
      if (!queue) return;
      queue = setRepeat(queue, mode);
      announce();
      emit();
    },
    /** Mismo ciclo que el botón de YouTube Music: nada, todo, una. */
    cycleRepeat: (times = 1) => {
      const modes: RepeatMode[] = ['off', 'all', 'one'];
      const current = modes.indexOf(queue?.repeat ?? 'off');
      if (!queue) return;
      queue = setRepeat(queue, modes[(current + times) % modes.length]);
      announce();
      emit();
    },
    youtubeStateChanged: (paused: boolean) => {
      owner.youtubeStateChanged(paused);
      if (owned === 'local' && owner.current() === 'youtube') {
        setOwner('youtube');
        emit();
      }
    },
    /** La pista actual dejó de estar disponible (carpeta o disco). */
    currentUnavailable: () => {
      stop('unavailable');
    },
    stop: () => stop(),
  };
};

export type LocalEngine = ReturnType<typeof createLocalEngine>;

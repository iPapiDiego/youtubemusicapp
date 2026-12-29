import {
  activeLocalTransport,
  LOCAL_AUDIO_ATTR,
  LOCAL_AUDIO_EVENT,
  setLocalTransport,
} from '@/providers/local-transport';
import { setAuxInput } from '@/utils/audio-line';

import { LOCAL_PLAYBACK, LOCAL_WANTED } from './channels';
import { createCoverLoader } from './cover-loader';
import { createLocalEngine, type LocalEngine } from './engine';
import { createMediaSessionGuard } from './media-session';
import {
  localKeyAction,
  type LocalKeyAction,
  type LocalKeyTarget,
} from './shortcuts';

import type { LocalPlayerState, LocalTrack } from './types';
import type { MusicPlayer } from '@/types/music-player';

// El elemento y su nodo sobreviven a desactivar y activar el plugin: solo puede
// haber un MediaElementAudioSourceNode por elemento.
let audio: HTMLAudioElement | undefined;
let node: MediaElementAudioSourceNode | undefined;
let guard: ReturnType<typeof createMediaSessionGuard> | undefined;
let teardown: (() => void) | undefined;

const mainVideo = () =>
  document.querySelector<HTMLVideoElement>(
    '#movie_player video.html5-main-video',
  );
const isMainVideo = (target: EventTarget | null): target is HTMLVideoElement =>
  target instanceof HTMLVideoElement &&
  target.classList.contains('html5-main-video') &&
  Boolean(target.closest('#movie_player'));

const isEditing = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    Boolean(
      target.closest('input, textarea, select, [contenteditable="true"]'),
    ));

const loadImage = (url: string) =>
  new Promise<HTMLImageElement | null>((resolve) => {
    const image = new Image();
    // Con CORS para poder pintarla en un lienzo (fondo y color del tema).
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });

export const installMediaSessionGuard = () => {
  if (!guard && navigator.mediaSession)
    guard = createMediaSessionGuard(navigator.mediaSession);
};

export const startPlayer = (api: MusicPlayer) => {
  if (teardown) return;
  installMediaSessionGuard();
  audio ??= new Audio();
  const element = audio;
  element.crossOrigin = 'anonymous';
  element.preload = 'auto';
  const root = document.documentElement;

  const connect = () => {
    const bus = window.__blyricsAudio;
    if (!bus) return;
    node ??= bus.context.createMediaElementSource(element);
    setAuxInput(bus.context, bus.source, node);
    if (bus.context.state !== 'running') bus.context.resume().catch(() => {});
    // Sin ninguna canción de YouTube cargada, los plugins de audio aún no se
    // han enganchado a la línea.
    if (bus.element.readyState === 0)
      document.dispatchEvent(
        new CustomEvent('peard:audio-can-play', {
          detail: {
            audioContext: bus.context,
            audioSource: bus.source,
            video: bus.element,
          },
        }),
      );
  };
  const syncVolume = () => {
    const video = mainVideo();
    if (!video) return;
    element.volume = video.volume;
    element.muted = video.muted;
  };

  const engine: LocalEngine = createLocalEngine({
    audio: element,
    youtube: {
      pause: () => api.pauseVideo(),
      isPaused: () => mainVideo()?.paused ?? true,
    },
    prepare: () => {
      syncVolume();
      connect();
    },
    ownerChanged: (owner) => {
      if (owner === 'local') {
        root.setAttribute(LOCAL_AUDIO_ATTR, '');
        guard?.claim({
          play: () => engine.resume(),
          pause: () => engine.pause(),
          stop: () => engine.pause(),
          previoustrack: () => engine.previous(),
          nexttrack: () => engine.next(),
          seekbackward: (d) => engine.seekBy(-(d.seekOffset ?? 10)),
          seekforward: (d) => engine.seekBy(d.seekOffset ?? 10),
          seekto: (d) => engine.seekTo(d.seekTime ?? 0),
        });
      } else {
        root.removeAttribute(LOCAL_AUDIO_ATTR);
        element.pause();
        guard?.release({
          play: () => api.playVideo(),
          pause: () => api.pauseVideo(),
          previoustrack: () => api.previousVideo(),
          nexttrack: () => api.nextVideo(),
          seekbackward: (d) => api.seekBy(-(d.seekOffset ?? 10)),
          seekforward: (d) => api.seekBy(d.seekOffset ?? 10),
          seekto: (d) => api.seekTo(d.seekTime ?? 0),
        });
      }
      document.dispatchEvent(new CustomEvent(LOCAL_AUDIO_EVENT));
    },
    wanted: (ids) => window.ipcRenderer.send(LOCAL_WANTED, ids),
    setTimer: (callback, ms) => window.setTimeout(callback, ms),
    clearTimer: (handle) => window.clearTimeout(handle as number),
  });

  // Lo que necesita el proceso principal (notificación, Discord, MPRIS…).
  let lastReport = 'null';
  let reported = '';
  const report = (state: LocalPlayerState) => {
    // Una pista que no llega a abrirse no se anuncia.
    if (
      state.owner === 'local' &&
      state.track &&
      state.track.id !== reported &&
      element.readyState < HTMLMediaElement.HAVE_CURRENT_DATA
    )
      return;
    reported = state.owner === 'local' ? (state.track?.id ?? '') : '';
    const payload =
      state.owner === 'local' && state.track
        ? {
            id: state.track.id,
            title: state.track.title,
            artist: state.track.artist,
            album: state.track.album,
            duration: Math.round(state.duration),
            elapsed: Math.floor(state.currentTime),
            paused: state.paused,
            shuffle: state.shuffle,
            repeat: state.repeat,
          }
        : null;
    const serialized = JSON.stringify(payload);
    if (serialized === lastReport) return;
    lastReport = serialized;
    window.ipcRenderer.send(LOCAL_PLAYBACK, payload);
  };
  let shown: LocalTrack | null = null;
  const unsubscribe = engine.subscribe((state) => {
    report(state);
    if (state.owner !== 'local') shown = null;
    else if (state.track && state.track !== shown) {
      shown = state.track;
      guard?.show(state.track);
    }
  });

  const onYoutube = (event: Event) => {
    if (isMainVideo(event.target))
      engine.youtubeStateChanged(event.type === 'pause');
  };
  const onVolume = (event: Event) => {
    if (isMainVideo(event.target)) syncVolume();
  };
  for (const type of ['play', 'playing', 'pause'])
    document.addEventListener(type, onYoutube, true);
  document.addEventListener('volumechange', onVolume, true);

  // Atajos propios de YouTube Music: mientras manda lo local no deben
  // despertar el vídeo.
  const keyTarget = (element: EventTarget | null): LocalKeyTarget => {
    if (!(element instanceof Element)) return 'none';
    if (element.matches('button, a[href], summary, [role="button"]'))
      return 'button';
    if (element.matches('.lm-row')) return 'row';
    return element.matches('[tabindex]:not([tabindex="-1"]), [role]')
      ? 'other'
      : 'none';
  };
  const onKey = (event: KeyboardEvent) => {
    if (!activeLocalTransport() || isEditing(event.target)) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const name = localKeyAction(event.key, event.shiftKey, () =>
      keyTarget(event.target),
    );
    if (!name) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type !== 'keydown' || event.repeat) return;
    const actions: Record<LocalKeyAction, () => void> = {
      toggle: () => engine.toggle(),
      next: () => engine.next(),
      previous: () => engine.previous(),
      back: () => engine.seekBy(-10),
      forward: () => engine.seekBy(10),
      shuffle: () => engine.setShuffle(),
      repeat: () => engine.cycleRepeat(),
      click: () => (event.target as HTMLElement).click(),
      swallow: () => {},
    };
    actions[name]();
  };
  for (const type of ['keydown', 'keyup', 'keypress'] as const)
    window.addEventListener(type, onKey, true);

  // Carpeta quitada o disco desconectado: Chromium seguiría sirviendo su caché.
  let checking = 0;
  const unsubscribeLibrary = window.localMusic?.subscribe(() => {
    const track = engine.state().track;
    if (!track) return;
    const check = ++checking;
    const find = async () => {
      for (let offset = 0; ; offset += 200) {
        const page = await window.localMusic!.page({
          search: track.title.slice(0, 200),
          offset,
          limit: 200,
        });
        const found = page.tracks.find((item) => item.id === track.id);
        if (found || offset + 200 >= page.total) return found;
      }
    };
    find()
      .then((found) => {
        if (check === checking && !found?.available)
          engine.currentUnavailable();
      })
      .catch(() => {});
  });

  setLocalTransport(engine);
  const loadCover = createCoverLoader(loadImage);
  window.localMusicPlayer = Object.freeze({
    play: engine.play,
    jump: engine.jump,
    toggle: engine.toggle,
    pause: engine.pause,
    resume: engine.resume,
    next: engine.next,
    previous: engine.previous,
    seekTo: engine.seekTo,
    setShuffle: engine.setShuffle,
    setRepeat: engine.setRepeat,
    stop: engine.stop,
    state: engine.state,
    subscribe: engine.subscribe,
    loadCover,
  });

  teardown = () => {
    engine.stop();
    unsubscribe();
    unsubscribeLibrary?.();
    setLocalTransport(null);
    for (const type of ['play', 'playing', 'pause'])
      document.removeEventListener(type, onYoutube, true);
    document.removeEventListener('volumechange', onVolume, true);
    for (const type of ['keydown', 'keyup', 'keypress'] as const)
      window.removeEventListener(type, onKey, true);
    const bus = window.__blyricsAudio;
    if (bus) setAuxInput(bus.context, bus.source, null);
    delete window.localMusicPlayer;
  };
};

export const stopPlayer = () => {
  teardown?.();
  teardown = undefined;
};

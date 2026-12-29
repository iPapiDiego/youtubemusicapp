// Estado de la vista: biblioteca, lista, reproductor y avisos.
import { createSignal } from 'solid-js';

import { t } from '@/i18n';

import { createArtwork } from './art';
import {
  loadAllTracks,
  mosaicTracks,
  type SortOrder,
  WARNING_KEYS,
} from './logic';

import type {
  LocalLibraryState,
  LocalMusicApi,
  LocalMusicPlayerApi,
  LocalPlayerState,
  LocalTrack,
} from '../types';

export const text = (key: string, values?: Record<string, unknown>) =>
  String(t(`plugins.local-music.view.${key}`, values ?? {}));

const TOAST_MS = 5000;

export const createViewStore = (
  library: LocalMusicApi,
  player: LocalMusicPlayerApi,
) => {
  const [state, setState] = createSignal<LocalLibraryState>({
    folders: [],
    scanning: false,
    warning: null,
  });
  const [tracks, setTracks] = createSignal<LocalTrack[]>([]);
  const [total, setTotal] = createSignal(0);
  const [loaded, setLoaded] = createSignal(false);
  const [failed, setFailed] = createSignal(false);
  const [search, setSearch] = createSignal('');
  const [order, setOrder] = createSignal<SortOrder>('title');
  const [playing, setPlaying] = createSignal<LocalPlayerState>(player.state());
  const [toast, setToast] = createSignal('');
  const [open, setOpen] = createSignal(false);
  const [playerOpen, setPlayerOpen] = createSignal(false);
  // Totales de toda la biblioteca: la búsqueda no los cambia.
  const [summary, setSummary] = createSignal({ count: 0, seconds: 0 });
  const [mosaic, setMosaic] = createSignal<LocalTrack[]>([], {
    equals: (a, b) =>
      a.length === b.length && a.every((item, i) => item.id === b[i].id),
  });
  const [artVersion, setArtVersion] = createSignal(0);
  const art = createArtwork(player);
  const forgetArt = () => {
    art.clear();
    setArtVersion(artVersion() + 1);
  };

  let disposed = false;
  let generation = 0;
  let debounce = 0;
  let toastTimer = 0;
  let listing: Promise<LocalTrack[] | undefined> = Promise.resolve([]);
  let stale = true;
  const summarize = (all: LocalTrack[]) => {
    stale = false;
    setSummary({
      count: all.length,
      seconds: all.reduce((sum, track) => sum + track.duration, 0),
    });
    setMosaic(mosaicTracks(all));
  };

  const notify = (message: string) => {
    window.clearTimeout(toastTimer);
    setToast(message);
    toastTimer = window.setTimeout(() => setToast(''), TOAST_MS);
  };

  const reload = () => {
    const mine = ++generation;
    const isCurrent = () => !disposed && mine === generation;
    listing = loadAllTracks(
      (query) => library.page(query),
      { search: search(), order: order() },
      isCurrent,
      (partial, count) => {
        // Al releer no se encoge la lista: se perdería la posición.
        if (partial.length < tracks().length) return;
        setTracks(partial);
        setTotal(count);
        setLoaded(true);
      },
    )
      .then((all) => {
        if (all && isCurrent()) {
          if (!search()) summarize(all);
          // Cambió la biblioteca con una búsqueda puesta: se cuenta aparte.
          else if (stale)
            loadAllTracks(
              (query) => library.page(query),
              { search: '', order: order() },
              isCurrent,
            )
              .then((full) => full && isCurrent() && summarize(full))
              .catch(() => {});
          setTracks(all);
          setTotal(all.length);
          setLoaded(true);
          setFailed(false);
        }
        return all;
      })
      .catch(() => {
        if (isCurrent()) {
          setFailed(true);
          setLoaded(true);
        }
        return undefined;
      });
  };
  const later = (ms: number) => {
    window.clearTimeout(debounce);
    debounce = window.setTimeout(reload, ms);
  };

  const unsubscribeLibrary = library.subscribe((value) => {
    setState(value);
    stale = true;
    if (!value.scanning) forgetArt();
    later(250);
  });
  let lastWarning = playing().warning;
  const unsubscribePlayer = player.subscribe((value) => {
    setPlaying(value);
    if (value.warning && value.warning !== lastWarning)
      notify(text(WARNING_KEYS[value.warning]));
    lastWarning = value.warning;
  });
  library
    .state()
    .then(setState)
    .catch(() => {});
  reload();

  const folderAction = (action: () => Promise<LocalLibraryState>) => () => {
    action()
      .then((value) => {
        setState(value);
        stale = true;
        forgetArt();
        later(0);
      })
      .catch(() => notify(text('action-failed')));
  };

  /** Reproduce la lista que se ve; si aún se está juntando, la espera. */
  const playList = (startId?: string, shuffle = false) => {
    listing.then(() => {
      const list = tracks();
      if (!list.length) return;
      const start =
        startId ??
        (shuffle
          ? list[Math.floor(Math.random() * list.length)].id
          : undefined);
      player.play(list, start, { shuffle });
    });
  };

  return {
    player,
    state,
    tracks,
    total,
    loaded,
    failed,
    search,
    order,
    playing,
    toast,
    open,
    setOpen,
    playerOpen,
    setPlayerOpen,
    summary,
    mosaic,
    art,
    artVersion,
    notify,
    setSearch(value: string) {
      setSearch(value);
      later(150);
    },
    setOrder(value: SortOrder) {
      if (value === order()) return;
      setOrder(value);
      later(0);
    },
    chooseFolder: folderAction(() => library.chooseFolder()),
    rescan: folderAction(() => library.rescan()),
    removeFolder: (id: string) =>
      folderAction(() => library.removeFolder(id))(),
    playAll: () => playList(),
    shuffleAll: () => playList(undefined, true),
    playTrack(track: LocalTrack) {
      const current = playing();
      if (current.owner === 'local' && current.track?.id === track.id)
        player.toggle();
      else playList(track.id);
    },
    dispose() {
      disposed = true;
      window.clearTimeout(debounce);
      window.clearTimeout(toastTimer);
      unsubscribeLibrary();
      unsubscribePlayer();
      art.dispose();
    },
  };
};

export type ViewStore = ReturnType<typeof createViewStore>;

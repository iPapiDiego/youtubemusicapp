// Estado de la vista: biblioteca, lista, reproductor y avisos.
import { createSignal } from 'solid-js';

import { t } from '@/i18n';

import { createArtwork } from './art';
import {
  loadAllTracks,
  type SortOrder,
  WARNING_KEYS,
} from './logic';

import type {
  LocalLibraryState,
  LocalList,
  LocalMusicApi,
  LocalMusicPlayerApi,
  LocalPlayerState,
  LocalTrack,
} from '../types';

export const text = (key: string, values?: Record<string, unknown>) =>
  String(t(`plugins.local-music.view.${key}`, values ?? {}));

const TOAST_MS = 5000;
/** La lista con todas las canciones; las demás tienen un id opaco. */
export const ALL_SONGS = 'all';

const listQuery = (id: string) => (id === ALL_SONGS ? {} : { list: id });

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
  // `null`: la portada con una tarjeta por carpeta.
  const [view, setViewId] = createSignal<string | null>(null);
  const [lists, setLists] = createSignal<LocalList[]>([]);
  const [listsLoaded, setListsLoaded] = createSignal(false);
  // De qué lista es la cola: navegar por otra no la cambia.
  const [source, setSource] = createSignal<{ id: string; name: string }>();
  const list = () => lists().find((item) => item.id === view());
  // Totales y mosaico de la lista abierta: la búsqueda no los cambia.
  const summary = () => {
    const shown = view() === ALL_SONGS ? lists() : [list()];
    return shown.reduce(
      (sum, item) => ({
        count: sum.count + (item?.count ?? 0),
        seconds: sum.seconds + (item?.duration ?? 0),
      }),
      { count: 0, seconds: 0 },
    );
  };
  const mosaicOf = (id: string) => {
    if (id !== ALL_SONGS)
      return lists().find((item) => item.id === id)?.covers ?? [];
    const firsts = lists().flatMap((item) => item.covers.slice(0, 1));
    const covers =
      firsts.length >= 4 ? firsts : lists().flatMap((item) => item.covers);
    return covers.slice(0, covers.length >= 4 ? 4 : 1);
  };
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
  let listsGeneration = 0;
  // Al absorber una carpeta su lista cambia de id: la que suena se sigue por
  // el nombre.
  const followSource = (value: LocalList[]) => {
    const current = source();
    if (!current || current.id === ALL_SONGS) return;
    if (value.some((item) => item.id === current.id)) return;
    const [match, ...others] = value.filter(
      (item) => item.name === current.name,
    );
    if (match && !others.length)
      setSource({ id: match.id, name: current.name });
  };
  const reloadLists = () => {
    const mine = ++listsGeneration;
    library
      .lists()
      .then((value) => {
        if (disposed || mine !== listsGeneration) return;
        setLists(value);
        setListsLoaded(true);
        followSource(value);
      })
      .catch(() => {
        if (!disposed && mine === listsGeneration) setFailed(true);
      });
  };

  const notify = (message: string) => {
    window.clearTimeout(toastTimer);
    setToast(message);
    toastTimer = window.setTimeout(() => setToast(''), TOAST_MS);
  };

  const reload = () => {
    reloadLists();
    const mine = ++generation;
    const isCurrent = () => !disposed && mine === generation;
    const shown = view();
    if (shown === null) {
      listing = Promise.resolve([]);
      return;
    }
    listing = loadAllTracks(
      (query) => library.page({ ...query, ...listQuery(shown) }),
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
        if (value.inside)
          notify(text('already-inside', { name: value.inside }));
        forgetArt();
        later(0);
      })
      .catch(() => notify(text('action-failed')));
  };

  const listName = (id: string, fallback = '') =>
    id === ALL_SONGS
      ? text('all-songs')
      : (lists().find((item) => item.id === id)?.name ?? fallback);

  const start = (
    id: string,
    tracksToPlay: LocalTrack[],
    startId: string | undefined,
    shuffle: boolean,
  ) => {
    if (!tracksToPlay.length) return;
    const first =
      startId ??
      (shuffle
        ? tracksToPlay[Math.floor(Math.random() * tracksToPlay.length)].id
        : undefined);
    setSource({ id, name: listName(id) });
    player.play(tracksToPlay, first, { shuffle });
  };

  /** Reproduce la lista que se ve; si aún se está juntando, la espera. */
  const playList = (startId?: string, shuffle = false) => {
    const shown = view();
    if (shown === null) return;
    listing.then(() => {
      if (view() === shown) start(shown, tracks(), startId, shuffle);
    });
  };

  /** La lista de la que sale lo que suena, o `null`. */
  const playingList = () => {
    const state = playing();
    return state.track && (state.owner === 'local' || state.waiting)
      ? (source()?.id ?? null)
      : null;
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
    view,
    lists,
    listsLoaded,
    list,
    summary,
    mosaicOf,
    playingList,
    sourceName: () => {
      const current = source();
      return current ? listName(current.id, current.name) : text('title');
    },
    setView(value: string | null) {
      if (value === view()) return;
      window.clearTimeout(debounce);
      setViewId(value);
      setSearch('');
      setTracks([]);
      setTotal(0);
      setLoaded(false);
      reload();
    },
    /** Botón de la tarjeta: reproduce la carpeta sin entrar en ella. */
    playCard(id: string) {
      if (playingList() === id) {
        player.toggle();
        return;
      }
      loadAllTracks(
        (query) => library.page({ ...query, ...listQuery(id) }),
        { order: 'title' },
        () => !disposed,
      )
        .then((all) => all && start(id, all, undefined, false))
        .catch(() => notify(text('action-failed')));
    },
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

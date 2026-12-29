// Monta la vista de la música local: entrada del menú, página, barra y avisos.
import { createEffect, createRoot, createSignal, Show } from 'solid-js';
import { render } from 'solid-js/web';

import { t } from '@/i18n';

import { Bar, type BarVariant, type VolumeControl } from './bar';
import { createSidebarEntry } from './entry';
import { Home } from './home';
import { Page } from './page';
import { PlayerView } from './player-view';
import { ALL_SONGS, createViewStore } from './store';

interface YoutubeVolume {
  getVolume(): number;
  setVolume(value: number): void;
  isMuted(): boolean;
  mute(): void;
  unMute(): void;
}

const OPEN_ATTR = 'data-local-music-page';
const BAR_ATTR = 'data-local-music-bar';
const PLAYER_ATTR = 'data-local-music-player';
const BAR_HEIGHT = 72;
const GUIDE_WIDTH = 240;

// La marca va en la clave de la entrada del historial: YouTube reescribe el
// estado al salir, la clave no cambia. Cada una recuerda su lista (`null`, la
// portada).
const marked = new Map<string, string | null>();
// Entradas de lista abiertas desde la portada: «atrás» es la del historial.
const fromHome = new Set<string>();
const entryKey = () =>
  (window as { navigation?: { currentEntry?: { key: string } | null } })
    .navigation?.currentEntry?.key ?? '';

const youtube = () =>
  document.querySelector<HTMLElement & YoutubeVolume>('#movie_player');
const layout = () => document.querySelector<HTMLElement>('ytmusic-app-layout');
const realBar = () =>
  document.querySelector<HTMLElement>('ytmusic-miniplayer') ??
  document.querySelector<HTMLElement>('ytmusic-player-bar');

const createVolume = () => {
  const read = () => ({
    // El deslizador de YouTube no usa la misma escala que getVolume().
    value: Number(
      document.querySelector<HTMLInputElement>(
        'ytmusic-player-bar #volume-slider',
      )?.value ??
        youtube()?.getVolume?.() ??
        100,
    ),
    muted: youtube()?.isMuted?.() ?? false,
  });
  const [current, setCurrent] = createSignal(read());
  const refresh = () => setCurrent(read());
  const control: VolumeControl = {
    value: () => current().value,
    muted: () => current().muted,
    set(value) {
      const player = youtube();
      if (player?.isMuted?.()) player.unMute();
      // El mismo camino que el volumen remoto de la app.
      const bar = document.querySelector<
        HTMLElement & { updateVolume?: (value: number) => void }
      >('ytmusic-player-bar');
      if (bar?.updateVolume) bar.updateVolume(value);
      else player?.setVolume(value);
      setCurrent({ value, muted: false });
    },
    toggle() {
      const player = youtube();
      if (!player) return;
      const muted = player.isMuted();
      if (muted) player.unMute();
      else player.mute();
      setCurrent({ value: read().value, muted: !muted });
    },
  };
  return { control, refresh };
};

let stop: (() => void) | undefined;

export const startView = () => {
  const library = window.localMusic;
  const player = window.localMusicPlayer;
  if (stop || !library || !player) return;

  createRoot((disposeRoot) => {
    const store = createViewStore(library, player);
    const root = document.documentElement;
    const [variant, setVariant] = createSignal<BarVariant>('mini');
    const volume = createVolume();
    const barShown = () => {
      const state = store.playing();
      return Boolean(state.track && (state.owner === 'local' || state.waiting));
    };

    const host = (className: string) => {
      const element = document.createElement('div');
      element.className = className;
      document.body.appendChild(element);
      return element;
    };
    const page = host('lm-page');
    const bar = host('lm-bar');
    const toast = host('lm-toast');
    const playerView = host('lm-player');
    playerView.setAttribute('role', 'region');
    playerView.setAttribute(
      'aria-label',
      t('plugins.local-music.view.player-view'),
    );
    page.setAttribute('role', 'region');
    page.setAttribute('aria-label', t('plugins.local-music.view.title'));
    toast.setAttribute('role', 'status');

    // Posición: entre la cabecera, el menú y la barra de la app.
    const place = () => {
      const mini = document.querySelector<HTMLElement>('#mini-guide-renderer');
      const drawer = document.querySelector('ytmusic-app-layout #guide');
      const left = mini?.offsetWidth
        ? mini.offsetWidth
        : drawer?.hasAttribute('opened') && drawer.hasAttribute('persistent')
          ? GUIDE_WIDTH
          : 0;
      const top =
        document.querySelector<HTMLElement>('ytmusic-nav-bar')?.offsetHeight;
      const current = layout();
      const playerBar = current
        ? Number.parseFloat(
            getComputedStyle(current).getPropertyValue(
              '--ytmusic-player-bar-height',
            ),
          )
        : 0;
      const bottom = barShown() ? BAR_HEIGHT : playerBar || 0;
      page.style.left = `${left}px`;
      page.style.top = `${top || 0}px`;
      page.style.bottom = `${bottom}px`;
      playerView.style.left = page.style.left;
      playerView.style.top = page.style.top;
      playerView.style.bottom = page.style.bottom;
      toast.style.bottom = `${bottom + 16}px`;

      const real = realBar();
      setVariant(real?.tagName === 'YTMUSIC-PLAYER-BAR' ? 'classic' : 'mini');
      const rect = real?.getBoundingClientRect();
      // Si la de YouTube está debajo, se ve su fondo; si no, se pone uno igual.
      const backed = Boolean(
        rect?.height && window.innerHeight - rect.top > rect.height * 0.5,
      );
      bar.style.width = backed && rect ? `${rect.width}px` : '100%';
      bar.classList.toggle('lm-bar-solid', !backed);
    };

    const entry = createSidebarEntry(
      () => t('plugins.local-music.view.title'),
      () => show(null),
    );

    let popping = 0;
    // La página del reproductor de YouTube taparía la nuestra.
    const closeYoutubePlayer = () => {
      if (layout()?.hasAttribute('player-page-open'))
        document
          .querySelector<HTMLElement>(
            '.toggle-player-page-button.ytmusic-player-bar',
          )
          ?.click();
    };
    const show = (view: string | null) => {
      const current = marked.get(entryKey());
      if (current !== view) {
        history.pushState(history.state, '', location.href);
        marked.set(entryKey(), view);
        if (current === null) fromHome.add(entryKey());
      }
      closeYoutubePlayer();
      store.setPlayerOpen(false);
      store.setView(view);
      store.setOpen(true);
    };
    const goBack = () => {
      if (fromHome.has(entryKey())) history.back();
      else show(null);
    };
    const hide = () => {
      store.setPlayerOpen(false);
      store.setOpen(false);
    };
    // El reproductor local se abre encima; «atrás» o el menú lo cierran.
    const openPlayer = () => {
      if (!barShown()) return;
      closeYoutubePlayer();
      store.setPlayerOpen(true);
    };
    const closePlayer = () => store.setPlayerOpen(false);
    const togglePlayer = () =>
      store.playerOpen() ? closePlayer() : openPlayer();
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !store.playerOpen()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      closePlayer();
    };

    const onPop = () => {
      window.clearTimeout(popping);
      popping = 0;
      store.setPlayerOpen(false);
      if (!marked.has(entryKey())) {
        store.setOpen(false);
        return;
      }
      // YouTube puede recargar la página de debajo al volver: no es salir.
      popping = window.setTimeout(() => (popping = 0), 1500);
      closeYoutubePlayer();
      store.setView(marked.get(entryKey()) ?? null);
      store.setOpen(true);
    };
    const onNavigateStart = () => {
      if (!popping) hide();
    };
    // Salir por el menú o el logo, aunque YouTube no llegue a navegar.
    const onClick = (event: Event) => {
      const target = event.target as Element | null;
      if (
        target?.closest?.(
          'ytmusic-guide-entry-renderer:not([data-local-music-entry]), ytmusic-logo, ytmusic-search-box, ytmusic-pivot-bar-item-renderer',
        )
      )
        hide();
    };
    let frame = 0;
    const relayout = () => {
      frame ||= window.setTimeout(() => {
        frame = 0;
        place();
      }, 50);
    };
    const onPage = () => {
      entry.sync();
      relayout();
    };
    const onVolume = () => volume.refresh();

    window.addEventListener('popstate', onPop);
    window.addEventListener('keydown', onEscape, true);
    window.addEventListener('resize', relayout);
    document.addEventListener('yt-navigate-start', onNavigateStart);
    document.addEventListener('yt-navigate-finish', onPage);
    document.addEventListener('click', onClick, true);
    document.addEventListener('volumechange', onVolume, true);
    const observer = new MutationObserver(relayout);
    const watched = [layout(), document.querySelector('#guide')];
    for (const target of watched)
      if (target) observer.observe(target, { attributes: true });
    const app = layout();
    if (app) observer.observe(app, { childList: true });

    // La portada recuerda dónde estaba y de qué tarjeta se salió.
    let homeScroll = 0;
    let homeFocus: string | null = null;
    const openList = (id: string) => {
      homeFocus = id;
      show(id);
    };
    const disposePage = render(
      () => (
        <Show
          fallback={
            <Home
              focus={homeFocus}
              onOpen={openList}
              onScroll={(top) => (homeScroll = top)}
              scrollTop={homeScroll}
              store={store}
            />
          }
          keyed
          when={store.view()}
        >
          {(_view) => <Page onBack={goBack} store={store} />}
        </Show>
      ),
      page,
    );
    const disposeBar = render(
      () => (
        <Show when={barShown()}>
          <Bar
            onOpen={togglePlayer}
            store={store}
            variant={variant}
            volume={volume.control}
          />
        </Show>
      ),
      bar,
    );
    const disposeToast = render(
      () => (
        <Show when={store.toast()}>
          <div class="lm-toast-text">{store.toast()}</div>
        </Show>
      ),
      toast,
    );

    const disposePlayer = render(() => <PlayerView store={store} />, playerView);

    // La lista abierta ya no existe (carpeta quitada): a la portada.
    createEffect(() => {
      const view = store.view();
      if (view === null || !store.listsLoaded()) return;
      const gone =
        view === ALL_SONGS ? !store.state().folders.length : !store.list();
      if (!gone) return;
      if (marked.has(entryKey())) marked.set(entryKey(), null);
      fromHome.delete(entryKey());
      store.setView(null);
    });
    createEffect(() => {
      const open = store.playerOpen();
      root.toggleAttribute(PLAYER_ATTR, open);
      playerView.classList.toggle('lm-open', open);
      playerView.inert = !open;
      if (open) place();
    });
    // Si vuelve YouTube, el reproductor local se cierra solo.
    createEffect(() => {
      if (!barShown()) store.setPlayerOpen(false);
    });
    createEffect(() => {
      const open = store.open();
      root.toggleAttribute(OPEN_ATTR, open);
      page.classList.toggle('lm-open', open);
      page.inert = !open;
      entry.setActive(open);
      if (open) place();
    });
    createEffect(() => {
      const shown = barShown();
      root.toggleAttribute(BAR_ATTR, shown);
      bar.classList.toggle('lm-open', shown);
      if (shown) volume.refresh();
      place();
    });
    stop = () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('keydown', onEscape, true);
      window.removeEventListener('resize', relayout);
      document.removeEventListener('yt-navigate-start', onNavigateStart);
      document.removeEventListener('yt-navigate-finish', onPage);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('volumechange', onVolume, true);
      observer.disconnect();
      window.clearTimeout(frame);
      window.clearTimeout(popping);
      entry.dispose();
      store.dispose();
      disposePage();
      disposeBar();
      disposeToast();
      disposePlayer();
      disposeRoot();
      playerView.remove();
      page.remove();
      bar.remove();
      toast.remove();
      root.removeAttribute(OPEN_ATTR);
      root.removeAttribute(BAR_ATTR);
      root.removeAttribute(PLAYER_ATTR);
    };
  });
};

export const stopView = () => {
  stop?.();
  stop = undefined;
};

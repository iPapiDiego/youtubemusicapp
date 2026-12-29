// Página «Música local»: cabecera, carpetas y lista virtualizada.
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  on,
  onCleanup,
  onMount,
  Show,
} from 'solid-js';

import { Cover } from './cover';
import { Icon, ICONS } from './icons';
import {
  durationParts,
  ROW_HEIGHT,
  rowDuration,
  rowKeyTarget,
  virtualRange,
  type SortOrder,
} from './logic';
import { Status } from './status';
import { ALL_SONGS, text, type ViewStore } from './store';

import type { LocalTrack } from '../types';

const Row = (props: {
  store: ViewStore;
  track: LocalTrack;
  index: number;
  tabbable: boolean;
  onFocus: () => void;
}) => {
  const current = () => {
    const playing = props.store.playing();
    return playing.owner === 'local' && playing.track?.id === props.track.id;
  };
  const sounding = () => current() && !props.store.playing().paused;
  const play = () => {
    if (props.track.available) props.store.playTrack(props.track);
  };
  return (
    <div
      aria-current={current() ? 'true' : undefined}
      aria-posinset={props.index + 1}
      aria-setsize={props.store.total()}
      class="lm-row"
      classList={{
        'lm-current': current(),
        'lm-sounding': sounding(),
        'lm-unavailable': !props.track.available,
      }}
      data-index={props.index}
      onDblClick={play}
      onFocusIn={() => props.onFocus()}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || event.target !== event.currentTarget)
          return;
        event.preventDefault();
        event.stopPropagation();
        play();
      }}
      role="listitem"
      style={{ transform: `translateY(${props.index * ROW_HEIGHT}px)` }}
      tabindex={props.tabbable ? 0 : -1}
    >
      <div class="lm-thumb">
        <Show keyed when={props.store.artVersion() + 1}>
          <Cover id={props.track.id} store={props.store} />
        </Show>
        <button
          aria-label={text(sounding() ? 'pause-song' : 'play-song', {
            title: props.track.title,
          })}
          class="lm-thumb-play"
          disabled={!props.track.available}
          onClick={play}
          tabindex={-1}
          type="button"
        >
          <Show
            fallback={<Icon d={ICONS.play} />}
            when={sounding()}
          >
            <span class="lm-speaker">
              <Icon d={ICONS.volume} />
            </span>
            <span class="lm-halt">
              <Icon d={ICONS.pause} />
            </span>
          </Show>
        </button>
      </div>
      <div class="lm-names">
        <div class="lm-name" title={props.track.title}>
          {props.track.title}
        </div>
        <div class="lm-artist" title={props.track.artist}>
          {[
            props.track.artist,
            props.store.order() === 'album' ? props.track.album : '',
          ]
            .filter(Boolean)
            .join(' • ')}
        </div>
      </div>
      <div class="lm-duration">{rowDuration(props.track.duration)}</div>
    </div>
  );
};

export const Page = (props: { store: ViewStore; onBack: () => void }) => {
  const { store } = props;
  let scroller: HTMLDivElement;
  let list: HTMLDivElement;
  let content: HTMLDivElement;
  let back: HTMLButtonElement;
  const [listTop, setListTop] = createSignal(0);
  const [scrollTop, setScrollTop] = createSignal(0);
  const [height, setHeight] = createSignal(window.innerHeight);
  const [focusIndex, setFocusIndex] = createSignal(0);
  const [managing, setManaging] = createSignal(false);
  const folders = () => store.state().folders;
  // Sin lista propia se ven todas las canciones.
  const all = () => store.view() === ALL_SONGS;
  const relevant = () =>
    all()
      ? folders()
      : folders().filter((folder) => folder.id === store.list()?.folderId);
  const title = () => (all() ? text('all-songs') : (store.list()?.name ?? ''));
  const description = () => {
    if (all())
      return folders()
        .map((folder) => folder.name)
        .join(', ');
    const list = store.list();
    return (list?.subfolder ? list.folderName : list?.detail) ?? '';
  };
  const hasSublists = () =>
    store
      .lists()
      .some(
        (item) => item.folderId === store.list()?.folderId && item.subfolder,
      );

  // Dónde empieza la lista dentro del desplazamiento (cambia con los avisos
  // y al pasar de dos columnas a una).
  const measure = () => {
    setHeight(scroller.clientHeight);
    setListTop(
      list.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top +
        scroller.scrollTop,
    );
  };
  onMount(() => {
    back.focus({ preventScroll: true });
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    observer.observe(content);
    onCleanup(() => observer.disconnect());
  });
  // Una búsqueda u orden nuevos empiezan arriba.
  createEffect(
    on(
      [store.search, store.order],
      () => {
        setFocusIndex(0);
        if (scrollTop() > listTop()) scroller.scrollTop = listTop();
      },
      { defer: true },
    ),
  );

  const range = createMemo(() =>
    virtualRange(
      store.tracks().length,
      scrollTop() - listTop(),
      height(),
    ),
  );
  const visible = createMemo(() =>
    store.tracks().slice(range().first, range().last),
  );
  const tabbable = () => {
    const { first, last } = range();
    const focus = focusIndex();
    if (focus >= first && focus < last) return focus;
    return Math.min(
      store.tracks().length - 1,
      Math.max(first, Math.ceil((scrollTop() - listTop()) / ROW_HEIGHT)),
    );
  };

  const onListKey = (event: KeyboardEvent) => {
    const row = (event.target as HTMLElement).closest<HTMLElement>('.lm-row');
    if (!row) return;
    const target = rowKeyTarget(
      event.key,
      Number(row.dataset.index),
      store.tracks().length,
      Math.max(1, Math.floor(height() / ROW_HEIGHT) - 1),
    );
    if (target === null) return;
    event.preventDefault();
    event.stopPropagation();
    const rowOffset = target * ROW_HEIGHT;
    const top = listTop() + rowOffset;
    if (top < scroller.scrollTop) scroller.scrollTop = top;
    else if (top + ROW_HEIGHT > scroller.scrollTop + scroller.clientHeight)
      scroller.scrollTop = top + ROW_HEIGHT - scroller.clientHeight;
    setScrollTop(scroller.scrollTop);
    setFocusIndex(target);
    list
      .querySelector<HTMLElement>(`[data-index="${target}"]`)
      ?.focus({ preventScroll: true });
  };

  const orders: SortOrder[] = ['title', 'artist', 'album'];

  const totals = () => {
    const { count, seconds } = store.summary();
    const { hours, minutes } = durationParts(seconds);
    return [
      text('songs', { count: count || store.total() }),
      [
        hours ? text('hours', { count: hours }) : '',
        minutes ? text('minutes', { count: minutes }) : '',
      ]
        .filter(Boolean)
        .join(text('and')),
    ]
      .filter(Boolean)
      .join(' • ');
  };
  // La carátula de la canción que suena de esta lista; si no, el mosaico.
  const headArt = () => {
    const { track } = store.playing();
    return store.playingList() === store.view() && track
      ? [track.id]
      : store.mosaicOf(store.view() ?? ALL_SONGS);
  };
  const listSounding = () =>
    store.playingList() === store.view() && !store.playing().paused;
  const togglePlay = () => {
    if (store.playingList() === store.view()) store.player.toggle();
    else store.playAll();
  };

  return (
    <div
      class="lm-scroller"
      onScroll={() => setScrollTop(scroller.scrollTop)}
      ref={(element) => {
        scroller = element;
      }}
    >
      <div
        class="lm-content"
        classList={{ 'lm-bare': !folders().length }}
        ref={(element) => {
          content = element;
        }}
      >
        <div class="lm-head">
          <button
            aria-label={text('back')}
            class="lm-round lm-back"
            onClick={() => props.onBack()}
            ref={(element) => {
              back = element;
            }}
            title={text('back')}
            type="button"
          >
            <Icon d={ICONS.back} size={20} />
          </button>
          <Show when={folders().length}>
            <div
              aria-hidden="true"
              class="lm-art"
              classList={{ 'lm-mosaic': headArt().length > 1 }}
            >
              <Show keyed when={store.artVersion() + 1}>
                <For each={headArt()}>
                  {(id) => (
                    <div class="lm-art-tile">
                      <Cover id={id} store={store} />
                    </div>
                  )}
                </For>
              </Show>
            </div>
          </Show>
          <h1 class="lm-title">{title()}</h1>
          <Show when={folders().length}>
            <div class="lm-kind">{text(all() ? 'kind' : 'folder-kind')}</div>
            <div class="lm-subtitle">{totals()}</div>
            <div class="lm-description">{description()}</div>
            <div class="lm-actions">
              <button
                aria-label={text('shuffle')}
                class="lm-round lm-shuffle-all"
                disabled={!store.tracks().length}
                onClick={() => store.shuffleAll()}
                title={text('shuffle')}
                type="button"
              >
                <Icon d={ICONS.shuffle} size={20} />
              </button>
              <button
                aria-label={text(listSounding() ? 'pause' : 'play')}
                class="lm-round lm-play-all"
                disabled={!store.tracks().length}
                onClick={togglePlay}
                title={text(listSounding() ? 'pause' : 'play')}
                type="button"
              >
                <Icon d={listSounding() ? ICONS.pause : ICONS.play} size={32} />
              </button>
              <button
                aria-expanded={managing()}
                aria-label={text('folders')}
                class="lm-round lm-manage"
                onClick={() => {
                  setManaging(!managing());
                  if (!managing()) return;
                  scroller.scrollTop = 0;
                  // En estrecho el panel queda debajo de la cabecera.
                  scroller
                    .querySelector('.lm-folders')
                    ?.scrollIntoView({ block: 'nearest' });
                }}
                title={text('folders')}
                type="button"
              >
                <Icon d={ICONS.folder} size={20} />
              </button>
            </div>
            <div class="lm-tools">
              <label class="lm-search">
                <Icon d={ICONS.search} size={20} />
                <input
                  aria-label={text('search')}
                  maxlength={200}
                  onInput={(event) =>
                    store.setSearch(event.currentTarget.value)
                  }
                  onKeyDown={(event) => event.stopPropagation()}
                  placeholder={text('search')}
                  spellcheck={false}
                  type="text"
                  value={store.search()}
                />
              </label>
              <div aria-label={text('sort-label')} class="lm-chips" role="group">
                <For each={orders}>
                  {(value) => (
                    <button
                      aria-pressed={store.order() === value}
                      class="lm-chip"
                      onClick={() => store.setOrder(value)}
                      type="button"
                    >
                      {text(`sort-${value}`)}
                    </button>
                  )}
                </For>
              </div>
            </div>
          </Show>
        </div>
        <div class="lm-main">
          <Show when={managing() && all() && folders().length}>
            <div class="lm-folders">
              <ul>
                <For each={folders()}>
                  {(folder) => (
                    <li>
                      <Icon d={ICONS.folder} />
                      <span class="lm-folder-name">{folder.name}</span>
                      <Show when={!folder.available}>
                        <span class="lm-folder-missing">
                          {text('folder-missing')}
                        </span>
                      </Show>
                      <button
                        aria-label={`${text('remove')}: ${folder.name}`}
                        class="lm-button lm-flat"
                        onClick={() => store.removeFolder(folder.id)}
                        type="button"
                      >
                        {text('remove')}
                      </button>
                    </li>
                  )}
                </For>
              </ul>
              <p class="lm-note">{text('remove-note')}</p>
              <div class="lm-actions">
                <button
                  class="lm-button"
                  disabled={store.state().scanning}
                  onClick={store.chooseFolder}
                  type="button"
                >
                  {text('add-folder')}
                </button>
                <button
                  class="lm-button"
                  disabled={store.state().scanning}
                  onClick={store.rescan}
                  type="button"
                >
                  {text('rescan')}
                </button>
              </div>
            </div>
          </Show>
          <Show when={managing() && store.list()}>
            {(list) => (
              <div class="lm-folders">
                <p class="lm-note">
                  {list().subfolder
                    ? text('subfolder-note', { name: list().folderName })
                    : text(
                        hasSublists() ? 'remove-note-all' : 'remove-note',
                      )}
                </p>
                <div class="lm-actions">
                  <button
                    class="lm-button lm-remove"
                    onClick={() => store.removeFolder(list().folderId)}
                    type="button"
                  >
                    {list().subfolder
                      ? text('remove-folder', { name: list().folderName })
                      : text('remove')}
                  </button>
                  <button
                    class="lm-button"
                    disabled={store.state().scanning}
                    onClick={store.rescan}
                    type="button"
                  >
                    {text('rescan')}
                  </button>
                </div>
              </div>
            )}
          </Show>
          <Status folders={relevant()} store={store} />
          <Show
            when={
              store.loaded() &&
              folders().length &&
              !store.state().scanning &&
              !store.tracks().length
            }
          >
            <div class="lm-empty">
              <p>{text(store.search() ? 'no-results' : 'no-songs')}</p>
            </div>
          </Show>
          <div
            aria-label={text('song-list')}
            class="lm-list"
            onKeyDown={onListKey}
            ref={(element) => {
              list = element;
            }}
            role="list"
            style={{ height: `${store.tracks().length * ROW_HEIGHT}px` }}
          >
            <For each={visible()}>
              {(track, position) => (
                <Row
                  index={range().first + position()}
                  onFocus={() => setFocusIndex(range().first + position())}
                  store={store}
                  tabbable={tabbable() === range().first + position()}
                  track={track}
                />
              )}
            </For>
          </div>
        </div>
      </div>
    </div>
  );
};

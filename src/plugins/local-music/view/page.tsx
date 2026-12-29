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

import { Icon, ICONS } from './icons';
import {
  ROW_HEIGHT,
  rowDuration,
  rowKeyTarget,
  virtualRange,
  type SortOrder,
} from './logic';
import { text, type ViewStore } from './store';

import type { LocalTrack } from '../types';

const COVER_DELAY_MS = 120;
const MAX_COVERS = 600;

const Cover = (props: { store: ViewStore; id: string }) => {
  const [url, setUrl] = createSignal(props.store.covers.get(props.id) ?? null);
  onMount(() => {
    if (props.store.covers.has(props.id)) return;
    let alive = true;
    // Al pasar de largo no se pide: solo lo que se queda a la vista.
    const timer = window.setTimeout(() => {
      props.store.player.loadCover(props.id).then((image) => {
        const { covers } = props.store;
        if (covers.size >= MAX_COVERS)
          covers.delete(covers.keys().next().value!);
        covers.set(props.id, image?.src ?? null);
        if (alive) setUrl(image?.src ?? null);
      });
    }, COVER_DELAY_MS);
    onCleanup(() => {
      alive = false;
      window.clearTimeout(timer);
    });
  });
  return (
    <Show fallback={<Icon d={ICONS.note} />} when={url()}>
      {(src) => <img alt="" draggable={false} src={src()} />}
    </Show>
  );
};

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
        <Cover id={props.track.id} store={props.store} />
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
          <Icon d={sounding() ? ICONS.pause : ICONS.play} />
        </button>
      </div>
      <div class="lm-names">
        <div class="lm-name" title={props.track.title}>
          {props.track.title}
        </div>
        <div class="lm-artist" title={props.track.artist}>
          {props.track.artist}
        </div>
      </div>
      <div class="lm-album" title={props.track.album}>
        {props.track.album}
      </div>
      <div class="lm-duration">{rowDuration(props.track.duration)}</div>
    </div>
  );
};

export const Page = (props: { store: ViewStore }) => {
  const { store } = props;
  let scroller: HTMLDivElement;
  let list: HTMLDivElement;
  const [scrollTop, setScrollTop] = createSignal(0);
  const [height, setHeight] = createSignal(window.innerHeight);
  const [focusIndex, setFocusIndex] = createSignal(0);
  const [managing, setManaging] = createSignal(false);
  const folders = () => store.state().folders;
  const offline = () => folders().filter((folder) => !folder.available);

  onMount(() => {
    const observer = new ResizeObserver(() => setHeight(scroller.clientHeight));
    observer.observe(scroller);
    onCleanup(() => observer.disconnect());
  });
  // Una búsqueda u orden nuevos empiezan arriba.
  createEffect(
    on(
      [store.search, store.order],
      () => {
        setFocusIndex(0);
        if (scrollTop() > list.offsetTop) scroller.scrollTop = list.offsetTop;
      },
      { defer: true },
    ),
  );

  const range = createMemo(() =>
    virtualRange(
      store.tracks().length,
      scrollTop() - (list?.offsetTop ?? 0),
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
      Math.max(first, Math.ceil((scrollTop() - list.offsetTop) / ROW_HEIGHT)),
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
    const top = list.offsetTop + rowOffset;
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

  return (
    <div
      class="lm-scroller"
      onScroll={() => setScrollTop(scroller.scrollTop)}
      ref={(element) => {
        scroller = element;
      }}
    >
      <div class="lm-content">
        <h1 class="lm-title">{text('title')}</h1>
        <Show when={folders().length}>
          <div class="lm-subtitle">
            {text('songs', { count: store.total() })}
          </div>
          <div class="lm-actions">
            <button
              class="lm-button lm-primary"
              disabled={!store.tracks().length}
              onClick={() => store.playAll()}
              type="button"
            >
              <Icon d={ICONS.play} size={20} />
              {text('play')}
            </button>
            <button
              class="lm-button"
              disabled={!store.tracks().length}
              onClick={() => store.shuffleAll()}
              type="button"
            >
              <Icon d={ICONS.shuffle} size={20} />
              {text('shuffle')}
            </button>
            <button
              aria-expanded={managing()}
              class="lm-button"
              onClick={() => setManaging(!managing())}
              type="button"
            >
              <Icon d={ICONS.folder} size={20} />
              {text('folders')}
            </button>
          </div>
        </Show>
        <Show when={managing() && folders().length}>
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
        <div aria-live="polite" class="lm-status">
          <For each={offline()}>
            {(folder) => (
              <p class="lm-banner">
                {text('disconnected', { name: folder.name })}
              </p>
            )}
          </For>
          <Show when={store.state().scanning}>
            <p class="lm-banner">
              <span aria-hidden="true" class="lm-spinner" />
              {text('scanning')}
            </p>
          </Show>
          <Show
            when={store.failed() || store.state().warning === 'scan-failed'}
          >
            <p class="lm-banner">{text('load-failed')}</p>
          </Show>
          <Show when={store.state().warning === 'folder-unreadable'}>
            <p class="lm-banner">{text('folder-unreadable')}</p>
          </Show>
        </div>
        <Show when={folders().length}>
          <div class="lm-tools">
            <label class="lm-search">
              <Icon d={ICONS.search} />
              <input
                aria-label={text('search')}
                maxlength={200}
                onInput={(event) => store.setSearch(event.currentTarget.value)}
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
        <Show when={store.loaded() && !folders().length}>
          <div class="lm-empty">
            <Icon d={ICONS.folder} size={48} />
            <p>{text('empty')}</p>
            <button
              class="lm-button lm-primary"
              onClick={store.chooseFolder}
              type="button"
            >
              {text('choose-folder')}
            </button>
          </div>
        </Show>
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
  );
};

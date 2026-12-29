// Portada de «Música local»: una tarjeta por carpeta, como la Biblioteca.
import { createSignal, For, onCleanup, onMount, Show } from 'solid-js';

import { Cover } from './cover';
import { Icon, ICONS } from './icons';
import { Status } from './status';
import { ALL_SONGS, text, type ViewStore } from './store';

interface CardProps {
  store: ViewStore;
  id: string;
  name: string;
  subtitle: string;
  available: boolean;
  observe: (element: Element, seen: () => void) => () => void;
  onOpen: (id: string) => void;
}

const Card = (props: CardProps) => {
  let element: HTMLLIElement;
  const [seen, setSeen] = createSignal(false);
  onMount(() => onCleanup(props.observe(element, () => setSeen(true))));
  const playingHere = () => props.store.playingList() === props.id;
  const sounding = () => playingHere() && !props.store.playing().paused;
  const covers = () => props.store.mosaicOf(props.id);
  return (
    <li
      class="lm-card"
      classList={{
        'lm-current': playingHere(),
        'lm-unavailable': !props.available,
      }}
      data-list={props.id}
      ref={(node) => {
        element = node;
      }}
    >
      <div class="lm-card-art">
        <button
          aria-current={playingHere() ? 'true' : undefined}
          aria-label={`${props.name} • ${props.subtitle}`}
          class="lm-card-open"
          onClick={() => props.onOpen(props.id)}
          type="button"
        >
          <span
            class="lm-card-covers"
            classList={{ 'lm-mosaic': covers().length > 1 }}
          >
            <Show
              fallback={<Icon d={ICONS.folder} size={48} />}
              when={covers().length}
            >
              <Show when={seen()}>
                <Show keyed when={props.store.artVersion() + 1}>
                  <For each={covers()}>
                    {(id) => (
                      <span class="lm-art-tile">
                        <Cover id={id} store={props.store} />
                      </span>
                    )}
                  </For>
                </Show>
              </Show>
            </Show>
          </span>
        </button>
        <Show when={props.available && covers().length}>
          <button
            aria-label={text(sounding() ? 'pause-list' : 'play-list', {
              name: props.name,
            })}
            class="lm-card-play"
            onClick={() => props.store.playCard(props.id)}
            type="button"
          >
            <Icon d={sounding() ? ICONS.pause : ICONS.play} />
          </button>
        </Show>
      </div>
      <div aria-hidden="true" class="lm-card-text">
        <div class="lm-card-name" title={props.name}>
          <Show when={playingHere()}>
            <Icon d={ICONS.volume} size={16} />
          </Show>
          <span>{props.name}</span>
        </div>
        <div class="lm-card-subtitle" title={props.subtitle}>
          {props.subtitle}
        </div>
      </div>
    </li>
  );
};

export const Home = (props: {
  store: ViewStore;
  onOpen: (id: string) => void;
  scrollTop: number;
  onScroll: (top: number) => void;
  focus: string | null;
}) => {
  const { store } = props;
  let scroller: HTMLDivElement;
  const waiting = new Map<Element, () => void>();
  let observer: IntersectionObserver | undefined;
  // Las carátulas, solo de las tarjetas que se llegan a ver.
  const observe = (element: Element, seen: () => void) => {
    observer ??= new IntersectionObserver(
      (items) => {
        for (const item of items) {
          if (!item.isIntersecting) continue;
          waiting.get(item.target)?.();
          waiting.delete(item.target);
          observer!.unobserve(item.target);
        }
      },
      { root: scroller, rootMargin: '100px' },
    );
    waiting.set(element, seen);
    observer.observe(element);
    return () => {
      waiting.delete(element);
      observer?.unobserve(element);
    };
  };
  onCleanup(() => observer?.disconnect());
  onMount(() => {
    scroller.scrollTop = props.scrollTop;
    // Al volver, el foco queda en la tarjeta de la que se salió.
    if (props.focus)
      scroller
        .querySelector<HTMLElement>(
          `[data-list="${props.focus}"] .lm-card-open`,
        )
        ?.focus({ preventScroll: true });
  });

  const folders = () => store.state().folders;
  const songs = (count: number) => text('songs', { count });
  const total = () =>
    store.lists().reduce((sum, item) => sum + item.count, 0);
  const ids = () => store.lists().map((item) => item.id);
  // Al quitar una carpeta, la tarjeta se lee una última vez antes de irse.
  const find = (id: string) =>
    store.lists().find((item) => item.id === id) ?? {
      name: '',
      detail: '',
      count: 0,
      available: false,
    };

  return (
    <div
      class="lm-scroller"
      onScroll={() => props.onScroll(scroller.scrollTop)}
      ref={(element) => {
        scroller = element;
      }}
    >
      <div class="lm-home">
        <div class="lm-home-head">
          <h1 class="lm-home-title">{text('title')}</h1>
          <Show when={folders().length}>
            <button
              class="lm-button lm-add"
              disabled={store.state().scanning}
              onClick={store.chooseFolder}
              type="button"
            >
              <Icon d={ICONS.folder} size={20} />
              {text('add-folder')}
            </button>
          </Show>
        </div>
        <Status folders={folders()} store={store} />
        <Show when={store.listsLoaded() && !folders().length}>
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
        <Show when={folders().length}>
          <ul aria-label={text('lists')} class="lm-grid">
            <Card
              available={total() > 0}
              id={ALL_SONGS}
              name={text('all-songs')}
              observe={observe}
              onOpen={props.onOpen}
              store={store}
              subtitle={songs(total())}
            />
            {/* Por id: al releer no se rehacen las tarjetas. */}
            <For each={ids()}>
              {(id) => (
                <Card
                  available={find(id).available}
                  id={id}
                  name={find(id).name}
                  observe={observe}
                  onOpen={props.onOpen}
                  store={store}
                  subtitle={[
                    find(id).available ? '' : text('folder-missing'),
                    songs(find(id).count),
                    find(id).detail,
                  ]
                    .filter(Boolean)
                    .join(' • ')}
                />
              )}
            </For>
          </ul>
        </Show>
      </div>
    </div>
  );
};

// Reproductor abierto de la música local: carátula grande y «A continuación»,
// como la página del reproductor de YouTube Music.
import { createEffect, createMemo, createSignal, For, on, Show } from 'solid-js';

import { Cover } from './cover';
import { Icon, ICONS } from './icons';
import { QUEUE_CURRENT_EXTRA, QUEUE_ROW, queueRowTop, rowDuration } from './logic';
import { text, type ViewStore } from './store';

const OVERSCAN = 6;

const Queue = (props: { store: ViewStore }) => {
  const { store } = props;
  let scroller: HTMLDivElement;
  let list: HTMLDivElement;
  const [scrollTop, setScrollTop] = createSignal(0);

  const tracks = createMemo(() => store.playing().order);
  const currentId = createMemo(() => store.playing().track?.id);
  const current = createMemo(() =>
    tracks().findIndex((track) => track.id === currentId()),
  );
  const offset = () => scrollTop() - (list?.offsetTop ?? 0);
  const visible = createMemo(() => {
    const first = Math.max(
      0,
      Math.floor(offset() / QUEUE_ROW) - OVERSCAN,
    );
    const height = scroller?.clientHeight || window.innerHeight;
    const last = Math.ceil((offset() + height) / QUEUE_ROW) + OVERSCAN;
    return tracks().slice(first, Math.max(first, last));
  });
  const indexes = createMemo(
    () => new Map(tracks().map((track, index) => [track.id, index])),
  );

  // Al abrir y al cambiar de canción, la actual queda a la vista.
  createEffect(
    on([store.playerOpen, current], ([open, index]) => {
      if (!open || index < 0) return;
      const top = list.offsetTop + queueRowTop(index, index);
      const above = top < scroller.scrollTop;
      const below = top + QUEUE_ROW > scroller.scrollTop + scroller.clientHeight;
      if (above || below)
        scroller.scrollTop = index ? top - QUEUE_ROW : 0;
      setScrollTop(scroller.scrollTop);
    }),
  );

  return (
    <div
      class="lm-side-scroll"
      onScroll={() => setScrollTop(scroller.scrollTop)}
      ref={(element) => {
        scroller = element;
      }}
    >
      <div class="lm-queue-head">
        <div class="lm-queue-from">{text('playing-from')}</div>
        <div class="lm-queue-name">{store.sourceName()}</div>
      </div>
      <div
        aria-label={text('up-next')}
        class="lm-queue"
        ref={(element) => {
          list = element;
        }}
        role="list"
        style={{
          height: `${(tracks().length * QUEUE_ROW) + QUEUE_CURRENT_EXTRA}px`,
        }}
      >
        <For each={visible()}>
          {(track) => {
            const index = () => indexes().get(track.id) ?? 0;
            const selected = () => track.id === currentId();
            return (
              <button
                aria-current={selected() ? 'true' : undefined}
                class="lm-queue-item"
                classList={{
                  'lm-current': selected(),
                  'lm-unavailable': !track.available,
                }}
                data-id={track.id}
                disabled={!track.available}
                onClick={() =>
                  selected() ? store.player.toggle() : store.player.jump(track.id)
                }
                role="listitem"
                style={{
                  transform: `translateY(${queueRowTop(index(), current())}px)`,
                }}
                type="button"
              >
                <span class="lm-thumb">
                  <Show keyed when={store.artVersion() + 1}>
                    <Cover id={track.id} store={store} />
                  </Show>
                  <span class="lm-thumb-play">
                    <Show
                      fallback={<Icon d={ICONS.play} size={20} />}
                      when={selected() && !store.playing().paused}
                    >
                      <Icon d={ICONS.volume} size={20} />
                    </Show>
                  </span>
                </span>
                <span class="lm-queue-names">
                  <span class="lm-queue-title">{track.title}</span>
                  <span class="lm-queue-artist">{track.artist}</span>
                </span>
                <span class="lm-queue-duration">
                  {rowDuration(track.duration)}
                </span>
              </button>
            );
          }}
        </For>
      </div>
    </div>
  );
};

export const PlayerView = (props: { store: ViewStore }) => {
  const { store } = props;
  const track = createMemo(() => store.playing().track?.id);
  return (
    <div class="lm-player-content">
      <div class="lm-main-panel">
        <div class="lm-stage">
          <Show keyed when={track()}>
            {(id) => <Cover id={id} store={store} />}
          </Show>
        </div>
      </div>
      <div class="lm-side">
        <div class="lm-tabs">
          <span class="lm-tab">{text('up-next')}</span>
        </div>
        <Queue store={store} />
      </div>
    </div>
  );
};

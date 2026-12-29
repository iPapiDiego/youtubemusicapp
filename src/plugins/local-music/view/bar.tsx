// Capa sobre la barra de reproducción mientras manda lo local. No toca el
// estado de YouTube: al volver, su barra sigue como estaba. Copia las dos
// barras que YouTube reparte: la clásica y la de «miniplayer».
import { createEffect, createSignal, on, Show } from 'solid-js';

import { Icon, ICONS } from './icons';
import { formatTime } from './logic';
import { text, type ViewStore } from './store';

export type BarVariant = 'classic' | 'mini';

export interface VolumeControl {
  value: () => number;
  muted: () => boolean;
  set: (value: number) => void;
  toggle: () => void;
}

const Button = (props: {
  class: string;
  label: string;
  icon: string;
  pressed?: boolean;
  onClick: () => void;
}) => (
  <button
    aria-label={props.label}
    aria-pressed={props.pressed}
    class={`lm-bar-button ${props.class}`}
    onClick={() => props.onClick()}
    title={props.label}
    type="button"
  >
    <Icon d={props.icon} />
  </button>
);

export const Bar = (props: {
  store: ViewStore;
  variant: () => BarVariant;
  volume: VolumeControl;
  onOpen: () => void;
}) => {
  const { store, volume } = props;
  const state = store.playing;
  const player = store.player;
  const [drag, setDrag] = createSignal<number | null>(null);
  const [cover, setCover] = createSignal<string | null>(null);
  createEffect(
    on(
      [() => state().track?.id, store.artVersion],
      ([id]) => {
        setCover(null);
        if (!id) return;
        store.art.load(id).then((url) => {
          if (state().track?.id === id) setCover(url);
        });
      },
    ),
  );
  const openLabel = () =>
    text(store.playerOpen() ? 'close-player' : 'open-player');

  const elapsed = () => drag() ?? state().currentTime;
  const progress = () =>
    state().duration ? (elapsed() / state().duration) * 100 : 0;
  const level = () => (volume.muted() ? 0 : volume.value());
  const playLabel = () => text(state().paused ? 'play' : 'pause');
  const repeatLabel = () => text(`repeat-${state().repeat}`);
  const time = () =>
    `${formatTime(elapsed())} / ${formatTime(state().duration)}`;

  return (
    <div
      aria-label={text('player-bar')}
      class="lm-bar-inner"
      classList={{
        'lm-classic': props.variant() === 'classic',
        'lm-mini': props.variant() === 'mini',
      }}
      onClick={(event) => {
        if (!(event.target as HTMLElement).closest('button, input'))
          props.onOpen();
      }}
      role="toolbar"
    >
      <input
        aria-label={text('seek')}
        aria-valuetext={time()}
        class="lm-progress"
        max={Math.max(1, Math.floor(state().duration))}
        min="0"
        onChange={(event) => {
          player.seekTo(Number(event.currentTarget.value));
          setDrag(null);
        }}
        onInput={(event) => setDrag(Number(event.currentTarget.value))}
        step="1"
        style={{ '--lm-fill': `${progress()}%` }}
        type="range"
        value={Math.floor(elapsed())}
      />
      <div class="lm-transport">
        <Button
          class="lm-shuffle"
          icon={ICONS.shuffle}
          label={text('shuffle')}
          onClick={() => player.setShuffle()}
          pressed={state().shuffle}
        />
        <Button
          class="lm-previous"
          icon={ICONS.previous}
          label={text('previous')}
          onClick={() => player.previous()}
        />
        <Button
          class="lm-toggle"
          icon={state().paused ? ICONS.play : ICONS.pause}
          label={playLabel()}
          onClick={() => player.toggle()}
        />
        <Button
          class="lm-next"
          icon={ICONS.next}
          label={text('next')}
          onClick={() => player.next()}
        />
        <button
          aria-label={repeatLabel()}
          aria-pressed={state().repeat !== 'off'}
          class="lm-bar-button lm-repeat"
          onClick={() =>
            player.setRepeat(
              state().repeat === 'off'
                ? 'all'
                : state().repeat === 'all'
                  ? 'one'
                  : 'off',
            )
          }
          title={repeatLabel()}
          type="button"
        >
          <Icon d={ICONS.repeat} />
          <Show when={state().repeat === 'one'}>
            <span aria-hidden="true" class="lm-repeat-one">
              1
            </span>
          </Show>
        </button>
      </div>
      <span class="lm-time">{time()}</span>
      <div class="lm-info">
        <div class="lm-cover">
          <Show fallback={<Icon d={ICONS.note} />} when={cover()}>
            {(src) => <img alt="" draggable={false} src={src()} />}
          </Show>
        </div>
        <button
          class="lm-info-text"
          onClick={() => props.onOpen()}
          type="button"
        >
          <span class="lm-info-title">{state().track?.title}</span>
          <span class="lm-info-byline">
            {[state().track?.artist, state().track?.album]
              .filter(Boolean)
              .join(' • ')}
          </span>
        </button>
        <span class="lm-info-spacer" />
      </div>
      <div class="lm-volume">
        <input
          aria-label={text('volume')}
          class="lm-volume-slider"
          max="100"
          min="0"
          onInput={(event) => volume.set(Number(event.currentTarget.value))}
          step="1"
          style={{ '--lm-fill': `${level()}%` }}
          type="range"
          value={level()}
        />
        <Button
          class="lm-mute"
          icon={level() ? ICONS.volume : ICONS.muted}
          label={text(level() ? 'mute' : 'unmute')}
          onClick={() => volume.toggle()}
        />
      </div>
      <button
        aria-expanded={store.playerOpen()}
        aria-label={openLabel()}
        class="lm-bar-button lm-expand"
        onClick={() => props.onOpen()}
        title={openLabel()}
        type="button"
      >
        <Icon d={ICONS.arrowUp} />
      </button>
    </div>
  );
};

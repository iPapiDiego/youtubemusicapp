// Carátula de una canción, pedida solo si se queda a la vista.
import { createSignal, onCleanup, onMount, Show } from 'solid-js';

import type { ViewStore } from './store';

const COVER_DELAY_MS = 120;

export const Cover = (props: { store: ViewStore; id: string }) => {
  const [url, setUrl] = createSignal(props.store.art.peek(props.id) ?? null);
  onMount(() => {
    if (url()) return;
    let alive = true;
    // Al pasar de largo no se pide: solo lo que se queda a la vista.
    const timer = window.setTimeout(() => {
      props.store.art.load(props.id).then((value) => {
        if (alive) setUrl(value);
      });
    }, COVER_DELAY_MS);
    onCleanup(() => {
      alive = false;
      window.clearTimeout(timer);
    });
  });
  return (
    <Show when={url()}>
      {(src) => <img alt="" draggable={false} src={src()} />}
    </Show>
  );
};

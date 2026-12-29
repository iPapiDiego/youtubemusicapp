// Avisos de la biblioteca, comunes a la portada y a cada lista.
import { For, Show } from 'solid-js';

import { text, type ViewStore } from './store';

import type { LocalFolder } from '../types';

export const Status = (props: {
  store: ViewStore;
  /** Las carpetas que atañen a lo que se ve. */
  folders: LocalFolder[];
}) => (
  <div aria-live="polite" class="lm-status">
    <For each={props.folders.filter((folder) => !folder.available)}>
      {(folder) => (
        <p class="lm-banner">{text('disconnected', { name: folder.name })}</p>
      )}
    </For>
    <Show when={props.store.state().scanning}>
      <p class="lm-banner">
        <span aria-hidden="true" class="lm-spinner" />
        {text('scanning')}
      </p>
    </Show>
    <Show
      when={
        props.store.failed() || props.store.state().warning === 'scan-failed'
      }
    >
      <p class="lm-banner">{text('load-failed')}</p>
    </Show>
    <Show when={props.store.state().warning === 'folder-unreadable'}>
      <p class="lm-banner">{text('folder-unreadable')}</p>
    </Show>
  </div>
);

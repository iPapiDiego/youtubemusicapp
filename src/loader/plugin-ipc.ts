type Listener = (...args: never[]) => unknown;

export interface PluginIpcTarget<H extends Listener, L extends Listener> {
  handle(channel: string, listener: H): void;
  /** Devuelve cómo quitar exactamente ese listener. */
  on(channel: string, listener: L): () => void;
  removeHandler(channel: string): void;
}

/**
 * Recuerda lo que cada plugin registra por IPC para quitarlo al descargarlo,
 * sin tocar listeners ajenos del mismo canal.
 */
export const createPluginIpcRegistry = <H extends Listener, L extends Listener>(
  ipc: PluginIpcTarget<H, L>,
) => {
  const disposers = new Map<string, Set<() => void>>();
  const handlers = new Map<string, () => void>();

  const track = (id: string, dispose: () => void) => {
    const set = disposers.get(id) ?? new Set();
    const once = () => {
      if (set.delete(once)) dispose();
    };
    disposers.set(id, set.add(once));
    return once;
  };

  const removeHandler = (channel: string) => {
    const owned = handlers.get(channel);
    if (owned) owned();
    else ipc.removeHandler(channel);
  };

  return {
    forPlugin: (id: string) => ({
      handle: (channel: string, listener: H) => {
        ipc.handle(channel, listener);
        handlers.set(
          channel,
          track(id, () => {
            handlers.delete(channel);
            ipc.removeHandler(channel);
          }),
        );
      },
      on: (channel: string, listener: L) =>
        track(id, ipc.on(channel, listener)),
      removeHandler,
    }),
    /** Devuelve cómo deshacer solo lo registrado a partir de ahora. */
    mark: (id: string) => {
      const before = new Set(disposers.get(id));
      return () => {
        for (const dispose of [...(disposers.get(id) ?? [])]) {
          if (!before.has(dispose)) dispose();
        }
      };
    },
    dispose: (id: string) => {
      for (const dispose of [...(disposers.get(id) ?? [])]) dispose();
    },
  };
};

/**
 * ¿Puede darse por descargado el backend? Un backend que es solo una función no
 * tiene stop: si no pide reinicio, basta con quitar lo que registró.
 */
export const canUnloadBackend = (
  hasStopped: boolean | null,
  plugin: { backend?: unknown; restartNeeded?: boolean },
) => {
  if (hasStopped) return true;
  if (typeof plugin.backend === 'function') return !plugin.restartNeeded;
  return hasStopped === null && !!plugin.backend;
};

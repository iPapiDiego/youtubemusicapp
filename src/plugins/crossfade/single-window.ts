type Destroyable = { isDestroyed(): boolean; destroy(): void };

/**
 * Una sola ventana viva (o creándose) a la vez. `create` devuelve null si falla;
 * la siguiente petición vuelve a intentarlo.
 */
export const createSingleWindow = <T extends Destroyable>(
  create: () => Promise<T | null>,
) => {
  let windowPromise: Promise<T | null> | null = null;
  let disposed = false;

  const get = async (): Promise<T | null> => {
    const pending = windowPromise;
    if (pending) {
      const existing = await pending;
      if (existing && !existing.isDestroyed()) return existing;
      // Otro que esperaba lo mismo puede haber publicado ya la nueva.
      if (windowPromise === pending) windowPromise = null;
    }
    if (disposed) return null;
    windowPromise ??= create();
    return windowPromise;
  };

  const peek = async () => (windowPromise ? await windowPromise : null);

  const dispose = async () => {
    disposed = true;
    const pending = windowPromise;
    windowPromise = null;
    const window = await pending;
    if (window && !window.isDestroyed()) window.destroy();
  };

  return { get, peek, dispose };
};

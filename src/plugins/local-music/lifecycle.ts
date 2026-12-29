/**
 * Arranque y parada en fila: desactivar y activar muy seguido no puede empezar
 * a registrar antes de que la parada anterior haya soltado todo.
 */
export const createLifecycle = <A extends unknown[]>(
  start: (...args: A) => Promise<void>,
  stop: () => Promise<void>,
) => {
  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = (action: () => Promise<void>) => {
    const next = queue.then(action);
    queue = next.catch(() => undefined);
    return next;
  };
  let stopped = false;
  return {
    start: (...args: A) =>
      enqueue(async () => {
        // El cargador limpia el IPC del plugin justo tras la parada: que
        // termine antes de volver a registrar.
        if (stopped) await new Promise((resolve) => setImmediate(resolve));
        stopped = false;
        await start(...args);
      }),
    stop: () =>
      enqueue(async () => {
        await stop();
        stopped = true;
      }),
  };
};

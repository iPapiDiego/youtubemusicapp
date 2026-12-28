type Clock = {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(timer: unknown): void;
};

const systemClock: Clock = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (timer) =>
    clearTimeout(timer as ReturnType<typeof setTimeout> | undefined),
};

/**
 * Llama a `close` cuando pasan `idleMs` sin ninguna tarea en curso; una tarea
 * nueva anula el cierre pendiente.
 */
export const createIdleCloser = (
  close: () => void,
  idleMs: number,
  clock: Clock = systemClock,
) => {
  let active = 0;
  let timer: unknown;

  return {
    run: async <T>(task: () => Promise<T>): Promise<T> => {
      active++;
      clock.clearTimeout(timer);
      try {
        return await task();
      } finally {
        if (--active === 0) timer = clock.setTimeout(close, idleMs);
      }
    },
  };
};

/**
 * Preparación compartida de la sesión de descarga: una sola a la vez. Si falla
 * o pasa el tope, se olvida y la siguiente petición lo intenta de nuevo; la
 * señal aborta las peticiones de la que se abandona.
 */
export const createSessionLoader = <T>(
  prepare: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
) => {
  let pending: Promise<T> | undefined;

  const run = async () => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const error = new Error('Timed out preparing the download session');
        controller.abort(error);
        reject(error);
      }, timeoutMs);
    });

    try {
      return await Promise.race([prepare(controller.signal), timeout]);
    } finally {
      clearTimeout(timer);
    }
  };

  return {
    get: (): Promise<T> => {
      pending ??= run().catch((error: unknown) => {
        pending = undefined;
        throw error;
      });
      return pending;
    },
  };
};

/** Información de una pista, esperando antes a que la sesión esté lista. */
export const fetchTrackInfo = async <
  S extends { music: { getInfo(id: string): Promise<unknown> } },
>(
  getSession: () => Promise<S>,
  id: string,
) => {
  const session = await getSession();
  const info = (await session.music.getInfo(id)) as Awaited<
    ReturnType<S['music']['getInfo']>
  >;
  return { session, info };
};

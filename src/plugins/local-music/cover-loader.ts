export const MAX_COVER_REQUESTS = 3;

/** Cola de carátulas: el protocolo tiene pocas plazas y las comparte el audio. */
export const createCoverLoader = <T>(
  load: (url: string) => Promise<T | null>,
  maximum = MAX_COVER_REQUESTS,
) => {
  const waiting: (() => void)[] = [];
  let active = 0;
  const pending = new Map<string, Promise<T | null>>();

  const run = async (id: string): Promise<T | null> => {
    if (active >= maximum)
      await new Promise<void>((resolve) => waiting.push(resolve));
    else active++;
    try {
      return await load(`glassy-local://cover/${id}`);
    } catch {
      return null;
    } finally {
      // La plaza pasa al siguiente sin liberarse.
      const resume = waiting.shift();
      if (resume) resume();
      else active--;
    }
  };

  return (id: string): Promise<T | null> => {
    let result = pending.get(id);
    if (!result) {
      result = run(id).finally(() => pending.delete(id));
      pending.set(id, result);
    }
    return result;
  };
};

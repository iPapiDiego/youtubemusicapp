import { readCover } from './cover';
import { createMediaHandler } from './media-protocol';

import type { Decoder } from './decoder';
import type { MediaSource } from './types';

export const createLimitedProtocol = (
  resolve: (id: string) => Promise<MediaSource | undefined>,
  maximum = 8,
  decoder?: Decoder,
) => {
  const media = createMediaHandler({ resolve, decoder });
  const readers = new Map<
    ReadableStreamDefaultReader<Uint8Array>,
    () => void
  >();
  const cancellations = new Map<
    ReadableStreamDefaultReader<Uint8Array>,
    Promise<void>
  >();
  const operations = new Set<Promise<void>>();
  let active = 0;
  let stopped = false;
  const shutdown = new AbortController();
  let generation = new AbortController();
  const handle = async (request: Request): Promise<Response> => {
    if (stopped || active >= maximum)
      return new Response(null, { status: 503 });
    active++;
    let finish!: () => void;
    const operation = new Promise<void>((resolve) => {
      finish = resolve;
    });
    operations.add(operation);
    const signal = AbortSignal.any([
      request.signal,
      shutdown.signal,
      generation.signal,
    ]);
    let transferred = false;
    let released = false;
    const release = () => {
      if (!released) {
        active--;
        released = true;
        operations.delete(operation);
        finish();
      }
    };
    try {
      const url = new URL(request.url);
      let response: Response;
      if (
        url.protocol === 'glassy-local:' &&
        url.hostname === 'cover' &&
        !url.username &&
        !url.password &&
        !url.port &&
        !url.search &&
        !url.hash &&
        /^\/[A-Za-z0-9_-]{16,}$/.test(url.pathname)
      ) {
        if (request.method !== 'GET' && request.method !== 'HEAD')
          return new Response(null, { status: 405 });
        const source = await resolve(url.pathname.slice(1));
        const cover = source && (await readCover(source, signal));
        if (!cover) return new Response(null, { status: 404 });
        const headers = new Headers({
          'Content-Type': cover.mime,
          'Content-Length': String(cover.bytes.byteLength),
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store',
          'Vary': 'Origin',
        });
        if (request.headers.get('origin') === 'https://music.youtube.com')
          headers.set(
            'Access-Control-Allow-Origin',
            'https://music.youtube.com',
          );
        response = new Response(
          request.method === 'HEAD' ? null : new Uint8Array(cover.bytes),
          { headers },
        );
      } else response = await media(request);
      if (signal.aborted || stopped) {
        await response.body?.cancel();
        return new Response(null, { status: 503 });
      }
      if (!response.body) return response;
      const reader = response.body.getReader();
      const close = () => {
        if (cancellations.has(reader)) return;
        readers.delete(reader);
        release();
      };
      readers.set(reader, close);
      transferred = true;
      const abort = () => {
        cancelReader(reader, close).catch(() => undefined);
      };
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted || stopped) abort();
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            const result = await reader.read();
            if (result.done) {
              signal.removeEventListener('abort', abort);
              close();
              controller.close();
            } else controller.enqueue(result.value);
          } catch {
            signal.removeEventListener('abort', abort);
            close();
            controller.error(new Error('Media unavailable'));
          }
        },
        async cancel() {
          signal.removeEventListener('abort', abort);
          await cancelReader(reader, close);
        },
      });
      return new Response(body, {
        status: response.status,
        headers: response.headers,
      });
    } catch {
      return new Response(null, { status: 404 });
    } finally {
      if (!transferred) release();
    }
  };
  const cancelReader = (
    reader: ReadableStreamDefaultReader<Uint8Array>,
    close: () => void,
  ): Promise<void> => {
    const pending = cancellations.get(reader);
    if (pending) return pending;
    const operation = reader
      .cancel()
      .catch(() => undefined)
      .finally(() => {
        cancellations.delete(reader);
        close();
      });
    cancellations.set(reader, operation);
    return operation;
  };
  const cancelActive = async () => {
    const previous = generation;
    const activeReaders = [...readers];
    const activeOperations = [...operations];
    generation = new AbortController();
    previous.abort();
    await Promise.allSettled(
      activeReaders.map(async ([reader, close]) => {
        await cancelReader(reader, close);
      }),
    );
    await Promise.allSettled(activeOperations);
  };
  const stop = async () => {
    stopped = true;
    shutdown.abort();
    await cancelActive();
    await Promise.allSettled([...operations]);
  };
  return { handle, cancelActive, stop };
};

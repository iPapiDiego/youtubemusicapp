import path from 'node:path';
import { Readable } from 'node:stream';

import { openAuthorizedFile } from './authorized-file';
import { DecodeError, type Decoder } from './decoder';

import type { MediaSource } from './types';

const mime: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
};
export const createMediaHandler =
  ({
    resolve,
    decoder,
  }: {
    resolve: (id: string) => Promise<MediaSource | undefined>;
    /** Para los formatos que Electron no abre; sirve su WAV temporal. */
    decoder?: Decoder;
  }) =>
  async (request: Request): Promise<Response> => {
    if (request.method !== 'GET' && request.method !== 'HEAD')
      return new Response(null, { status: 405 });
    try {
      const url = new URL(request.url);
      if (
        url.protocol !== 'glassy-local:' ||
        url.hostname !== 'track' ||
        url.port ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        !/^\/[A-Za-z0-9_-]+$/.test(url.pathname)
      )
        return new Response(null, { status: 404 });
      const source = await resolve(url.pathname.slice(1));
      if (!source) return new Response(null, { status: 404 });
      // La autorización del original se comprueba en cada petición, también
      // cuando se sirve su versión decodificada.
      const decoded = await decoder?.open(url.pathname.slice(1), source);
      const file = decoded ?? (await openAuthorizedFile(source));
      try {
        const stat = await file.stat();
        if (!stat.isFile()) {
          await file.close();
          return new Response(null, { status: 404 });
        }
        const headers = new Headers({
          'Content-Type': decoded
            ? 'audio/wav'
            : (mime[path.extname(source.path).toLowerCase()] ??
              'application/octet-stream'),
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'no-store',
        });
        if (request.headers.get('origin') === 'https://music.youtube.com') {
          headers.set(
            'Access-Control-Allow-Origin',
            'https://music.youtube.com',
          );
          headers.set('Vary', 'Origin');
        }
        let start = 0;
        let end = stat.size - 1;
        let status = 200;
        const range = request.headers.get('range');
        if (range !== null) {
          const match = /^bytes=(\d*)-(\d*)$/.exec(range);
          if (!match || (!match[1] && !match[2])) {
            await file.close();
            return new Response(null, {
              status: 416,
              headers: { 'Content-Range': `bytes */${stat.size}` },
            });
          }
          if (!match[1]) start = Math.max(0, stat.size - Number(match[2]));
          else {
            start = Number(match[1]);
            if (match[2]) end = Math.min(end, Number(match[2]));
          }
          if (
            !Number.isSafeInteger(start) ||
            !Number.isSafeInteger(end) ||
            start > end ||
            start >= stat.size
          ) {
            await file.close();
            return new Response(null, {
              status: 416,
              headers: { 'Content-Range': `bytes */${stat.size}` },
            });
          }
          status = 206;
          headers.set('Content-Range', `bytes ${start}-${end}/${stat.size}`);
        }
        headers.set('Content-Length', String(Math.max(0, end - start + 1)));
        if (request.method === 'HEAD' || stat.size === 0) {
          await file.close();
          return new Response(null, { status, headers });
        }
        const stream = file.createReadStream({ start, end, autoClose: true });
        return new Response(Readable.toWeb(stream) as ReadableStream, {
          status,
          headers,
        });
      } catch (error) {
        await file.close().catch(() => {});
        throw error;
      }
    } catch (error) {
      return new Response(null, {
        status: error instanceof DecodeError ? 415 : 404,
      });
    }
  };

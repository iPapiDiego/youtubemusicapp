// Carátulas de la vista: incrustada o de la carpeta (vía el protocolo local)
// y, si no hay, una generada aquí. La de la canción que suena se publica en
// <html> para el fondo animado y el color del tema.
import { generatedCover } from './logic';

import type { LocalMusicPlayerApi, LocalPlayerState } from '../types';

export const ART_ATTR = 'data-glassy-local-art';
/** Solo con carátula generada: de ella sale el color, no el fondo. */
export const TINT_ATTR = 'data-glassy-local-tint';
const MAX_ART = 300;
const ART_SIZE = 720;

/** Copia reducida: la original puede ser enorme. */
const thumbnail = (image: HTMLImageElement) =>
  new Promise<string>((resolve) => {
    const scale = Math.min(
      1,
      ART_SIZE / Math.min(image.naturalWidth, image.naturalHeight),
    );
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => resolve(blob ? URL.createObjectURL(blob) : image.src),
      'image/jpeg',
      0.9,
    );
  });

/** Como imagen de mapa de bits: el fondo no sabe leer un SVG. */
const generated = (id: string) =>
  new Promise<HTMLImageElement | string>((resolve) => {
    const source = generatedCover(id);
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(source);
    image.src = source;
  });

/**
 * Las generadas son claras para que el color del tema se lea; de fondo, esa
 * claridad se comería el texto blanco.
 */
const dimmed = (url: string) =>
  new Promise<string>((resolve) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d');
      if (!context) return resolve(url);
      context.drawImage(image, 0, 0);
      context.fillStyle = 'rgba(0, 0, 0, 0.5)';
      context.fillRect(0, 0, canvas.width, canvas.height);
      canvas.toBlob(
        (blob) => resolve(blob ? URL.createObjectURL(blob) : url),
        'image/jpeg',
        0.9,
      );
    };
    image.onerror = () => resolve(url);
    image.src = url;
  });

export const createArtwork = (player: LocalMusicPlayerApi) => {
  const cache = new Map<string, string>();
  const pending = new Map<string, Promise<string>>();
  // Lo que se está viendo de la canción actual no se libera.
  const pinned: string[] = [];
  const made = new Set<string>();
  // Las últimas copias oscuras: el fondo puede estar aún cargando una.
  const backdrops: string[] = [];
  let generation = 0;

  const release = (url: string) => {
    if (url.startsWith('blob:')) URL.revokeObjectURL(url);
  };
  const trim = () => {
    for (const [id, url] of cache) {
      if (cache.size <= MAX_ART) break;
      if (pinned.includes(id)) continue;
      cache.delete(id);
      release(url);
    }
  };
  const peek = (id: string) => {
    const url = cache.get(id);
    if (url !== undefined) {
      cache.delete(id);
      cache.set(id, url);
    }
    return url;
  };
  const load = (id: string): Promise<string> => {
    const cached = peek(id);
    if (cached !== undefined) return Promise.resolve(cached);
    let result = pending.get(id);
    if (!result) {
      const mine = generation;
      result = player
        .loadCover(id)
        .then((image) => {
          if (image) made.delete(id);
          else made.add(id);
          return image ?? generated(id);
        })
        .then((image) =>
          typeof image === 'string' ? image : thumbnail(image),
        )
        .then((url) => {
          if (mine !== generation) return url;
          cache.set(id, url);
          trim();
          return url;
        })
        .finally(() => pending.delete(id));
      pending.set(id, result);
    }
    return result;
  };

  let current: string | null = null;
  const publish = (state: LocalPlayerState) => {
    const id =
      (state.owner === 'local' || state.waiting) && state.track
        ? state.track.id
        : null;
    if (id === current) return;
    current = id;
    const root = document.documentElement;
    if (!id) {
      pinned.length = 0;
      root.removeAttribute(ART_ATTR);
      root.removeAttribute(TINT_ATTR);
      return;
    }
    pinned.unshift(id);
    pinned.length = Math.min(pinned.length, 3);
    load(id).then(async (url) => {
      const backdrop = made.has(id) ? await dimmed(url) : url;
      if (backdrop !== url) {
        backdrops.push(backdrop);
        while (backdrops.length > 3) release(backdrops.shift()!);
      }
      if (current !== id) return;
      if (backdrop === url) root.removeAttribute(TINT_ATTR);
      else root.setAttribute(TINT_ATTR, url);
      root.setAttribute(ART_ATTR, backdrop);
    });
  };
  const unsubscribe = player.subscribe(publish);
  publish(player.state());

  /** Carpetas cambiadas: la misma canción puede tener otra imagen. */
  const clear = () => {
    generation++;
    pending.clear();
    for (const [id, url] of cache) {
      if (pinned.includes(id)) continue;
      cache.delete(id);
      release(url);
    }
  };

  return {
    peek,
    load,
    clear,
    dispose() {
      unsubscribe();
      current = null;
      document.documentElement.removeAttribute(ART_ATTR);
      document.documentElement.removeAttribute(TINT_ATTR);
      backdrops.splice(0).forEach(release);
      pinned.length = 0;
      clear();
    },
  };
};

export type Artwork = ReturnType<typeof createArtwork>;

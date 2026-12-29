import type { LocalTrack } from './types';

const entities: Record<string, string> = {
  '&amp;': '&',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&lt;': '<',
  '&gt;': '>',
};

/** Una sola pasada: «&amp;lt;» queda como «&lt;». El resultado es texto, no HTML. */
export const decodeEntities = (text: string) =>
  text.replace(/&(?:amp|quot|#39|apos|lt|gt);/g, (entity) => entities[entity]);

/**
 * Solo para mostrar: el índice guarda el texto original, así que los índices
 * de antes valen igual y nada se decodifica dos veces.
 */
export const decodeTrack = <T extends LocalTrack>(track: T): T => ({
  ...track,
  title: decodeEntities(track.title),
  artist: decodeEntities(track.artist),
  album: decodeEntities(track.album),
});

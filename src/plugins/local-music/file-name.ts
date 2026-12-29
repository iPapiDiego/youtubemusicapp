import path from 'node:path';

import type { IndexEntry } from './types';

// Solo coletillas evidentes de vídeo; remix, remasterizado, en vivo y feat quedan.
const videoNote =
  /^(?:(?:hd|hq|4k)\s+)?(?:official\s+(?:(?:hd|music|lyrics?)\s+)?video|video(?:\s*clip)?\s+oficial|music\s+video|lyrics?(?:\s+video)?|with\s+lyrics)(?:\s+(?:hd|hq|4k|(?:19|20)\d\d))?$/i;
const groups = /\s*(?:\(([^()]*)\)|\[([^[\]]*)\]|~([^~]*)~?)/g;

/**
 * «Artista - Título» a partir del nombre de un archivo sin etiquetas. Si no hay
 * exactamente un « - » con texto a ambos lados, el nombre se queda como está.
 */
export const namesFromFile = (name: string) => {
  const parts = name
    .replace(
      groups,
      (match: string, round?: string, square?: string, tilde?: string) =>
        videoNote.test((round ?? square ?? tilde ?? '').trim()) ? '' : match,
    )
    .split(/(?:^|\s+)-(?:\s+|$)/)
    .map((part) => part.trim());
  return parts.length === 2 && parts[0] && parts[1]
    ? { artist: parts[0], title: parts[1] }
    : { artist: '', title: name };
};

/** Pone al día una entrada que todavía lleva el nombre del archivo como título. */
export const withFileNames = (entry: IndexEntry): IndexEntry => {
  const name = path
    .basename(entry.relativePath, path.extname(entry.relativePath))
    .slice(0, 1024);
  return entry.artist || entry.title !== name
    ? entry
    : { ...entry, ...namesFromFile(name) };
};

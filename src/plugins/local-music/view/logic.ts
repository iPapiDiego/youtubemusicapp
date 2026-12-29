// Lógica pura de la vista: sin DOM real, para poder probarla.
import type {
  LocalLibraryPage,
  LocalLibraryQuery,
  LocalPlayerWarning,
  LocalTrack,
} from '../types';

export const ROW_HEIGHT = 76;
export const PAGE_LIMIT = 200;

export type SortOrder = 'title' | 'artist' | 'album';

/** Filas [first, last) que hay que pintar. `offset`: píxeles de la lista ya pasados. */
export const virtualRange = (
  total: number,
  offset: number,
  height: number,
  rowHeight = ROW_HEIGHT,
  overscan = 6,
) => {
  const first = Math.max(
    0,
    Math.min(total, Math.floor(offset / rowHeight) - overscan),
  );
  const last = Math.max(
    first,
    Math.min(total, Math.ceil((offset + height) / rowHeight) + overscan),
  );
  return { first, last };
};

/** Junta las páginas; `undefined` si la consulta quedó obsoleta. */
export const loadAllTracks = async (
  page: (query: LocalLibraryQuery) => Promise<LocalLibraryPage>,
  query: Pick<LocalLibraryQuery, 'search' | 'order'>,
  isCurrent: () => boolean,
  onPartial?: (tracks: LocalTrack[], total: number) => void,
): Promise<LocalTrack[] | undefined> => {
  const tracks: LocalTrack[] = [];
  for (let offset = 0; ; offset += PAGE_LIMIT) {
    const result = await page({ ...query, offset, limit: PAGE_LIMIT });
    if (!isCurrent()) return undefined;
    tracks.push(...result.tracks);
    const done = tracks.length >= result.total || !result.tracks.length;
    if (done) return tracks;
    // Solo la primera página se enseña a medias: lo demás llega de una vez.
    if (offset === 0) onPartial?.([...tracks], result.total);
  }
};

export const formatTime = (seconds: number) => {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const whole = Math.floor(seconds);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = String(whole % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
};

/** En las filas, una duración desconocida se deja vacía. */
export const rowDuration = (seconds: number) =>
  seconds > 0 ? formatTime(seconds) : '';

/** «3 horas y 23 minutos»: las partes que hay que nombrar. */
export const durationParts = (seconds: number) => {
  const minutes = Number.isFinite(seconds) ? Math.round(seconds / 60) : 0;
  return { hours: Math.floor(minutes / 60), minutes: minutes % 60 };
};

/** Hasta 4 canciones de discos distintos para el mosaico de la cabecera. */
export const mosaicTracks = (tracks: readonly LocalTrack[], wanted = 4) => {
  const picked: LocalTrack[] = [];
  const seen = new Set<string>();
  // Sin mirar toda la biblioteca: basta con el principio de la lista.
  for (const track of tracks.slice(0, 500)) {
    const key = track.album || track.id;
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push(track);
    if (picked.length === wanted) return picked;
  }
  return picked.slice(0, 1);
};

const hash = (value: string) => {
  let result = 2166136261;
  for (let i = 0; i < value.length; i++)
    result = Math.imul(result ^ value.charCodeAt(i), 16777619);
  return result >>> 0;
};

/** Luminancia relativa (WCAG) de un color HSL. */
const luminance = (hue: number, saturation: number, lightness: number) => {
  const chroma = saturation * Math.min(lightness, 1 - lightness);
  const channel = (n: number) => {
    const k = (n + (hue / 30)) % 12;
    const value = lightness - (chroma * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
    return value <= 0.040_45
      ? value / 12.92
      : ((value + 0.055) / 1.055) ** 2.4;
  };
  return (0.2126 * channel(0)) + (0.7152 * channel(8)) + (0.0722 * channel(4));
};

/**
 * El tema oscurece un 30 % el color de la carátula y con él pinta el avance
 * sobre la barra negra: cada tono necesita su claridad (los azules, más).
 */
const coverLightness = (hue: number) => {
  let lightness = 62;
  while (lightness < 82 && luminance(hue, 0.6, lightness * 0.007) < 0.15)
    lightness++;
  return lightness;
};

/** Carátula sobria hecha en local: la misma canción da siempre la misma. */
export const generatedCover = (id: string) => {
  const seed = hash(id);
  const hue = seed % 360;
  const next = (hue + 20 + ((seed >>> 9) % 30)) % 360;
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="720" height="720" viewBox="0 0 24 24">' +
    '<linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
    `<stop offset="0" stop-color="hsl(${hue},62%,${coverLightness(hue) + 8}%)"/>` +
    `<stop offset="1" stop-color="hsl(${next},62%,${coverLightness(next) - 6}%)"/>` +
    '</linearGradient><rect width="24" height="24" fill="url(#g)"/>' +
    '<path fill="#fff" fill-opacity=".9" transform="translate(7.2 7.2) scale(.4)" ' +
    'd="M19 3v13.5a3.5 3.5 0 11-2-3.163V7.28l-8 1.6v9.62a3.5 3.5 0 11-2-3.163V5.4L19 3Z"/></svg>';
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
};

/**
 * Cola virtualizada: filas de alto fijo y la actual, con más margen.
 * `current`: posición de la que suena, o -1.
 */
export const queueRowTop = (
  index: number,
  current: number,
  rowHeight = QUEUE_ROW,
  extra = QUEUE_CURRENT_EXTRA,
) =>
  (index * rowHeight) +
  (current >= 0 && index > current ? extra : 0) +
  (index === current ? extra / 4 : 0);

export const QUEUE_ROW = 64;
export const QUEUE_CURRENT_EXTRA = 8;

export const WARNING_KEYS = {
  'skipped': 'warning-skipped',
  'none-playable': 'warning-none-playable',
  'unavailable': 'warning-unavailable',
  'youtube-not-paused': 'warning-youtube-not-paused',
} as const satisfies Record<LocalPlayerWarning, string>;

/** Destino de una tecla de navegación dentro de la lista, o `null`. */
export const rowKeyTarget = (
  key: string,
  index: number,
  total: number,
  pageRows: number,
) => {
  const moves: Record<string, number> = {
    ArrowUp: index - 1,
    ArrowDown: index + 1,
    PageUp: index - pageRows,
    PageDown: index + pageRows,
    Home: 0,
    End: total - 1,
  };
  if (!(key in moves) || total < 1) return null;
  return Math.max(0, Math.min(total - 1, moves[key]));
};

export interface EntryHost<T> {
  /** Entradas nuestras que ya hay dentro. */
  find: () => T[];
  create: () => T;
  append: (entry: T) => void;
  remove: (entry: T) => void;
}

/** Deja exactamente una entrada, haya repintado YouTube lo que haya repintado. */
export const ensureSingleEntry = <T>(host: EntryHost<T>): T => {
  const [first, ...extra] = host.find();
  for (const entry of extra) host.remove(entry);
  if (first !== undefined) return first;
  const created = host.create();
  host.append(created);
  return created;
};

/** La entrada «Biblioteca» de la guía, por sus datos (no por el idioma). */
export const isLibraryData = (data: unknown) => {
  const value = data as
    | { targetId?: string; icon?: { iconType?: string } }
    | undefined;
  return (
    value?.targetId === 'library-guide-item' ||
    value?.icon?.iconType === 'TAB_BOOKMARK'
  );
};

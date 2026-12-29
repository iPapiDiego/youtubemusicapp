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

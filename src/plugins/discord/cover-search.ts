import { createHash } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

import type { LocalNowPlaying } from '@/providers/local-playback';

/**
 * Carátula pública de una canción local, con la iTunes Search API (sin clave,
 * unas 20 llamadas por minuto). De este equipo solo salen título y artista.
 */

const ENDPOINT = 'https://itunes.apple.com/search';
const IMAGE_HOST = /^is[1-5]-ssl\.mzstatic\.com$/;
const MAX_BYTES = 512 * 1024;
const MAX_ENTRIES = 500;
const DAY = 24 * 60 * 60 * 1000;
const FOUND_TTL = 30 * DAY;
const MISSING_TTL = 3 * DAY;

// Coletillas que no cambian de qué grabación se trata.
const NOISE =
  /\s*(?:[([]\s*(?:ncs(?:\s+release)?|official(?:\s+(?:music|lyric))?(?:\s+(?:video|audio))?|lyrics?\s+video|visuali[sz]er)\s*[)\]]|[-|]\s*ncs\s+release\s*$)/gi;
const FEAT_GROUP = /\s*[([]\s*(?:feat\.?|ft\.?|featuring)\s+([^)\]]+)[)\]]/gi;
const FEAT_TAIL = /\s+(?:feat\.?|ft\.?|featuring)\s+([^([]+)$/i;
const ARTIST_SEPARATOR =
  /\s*(?:[,;&+]|\s(?:x|×|and|vs\.?|feat\.?|ft\.?|featuring)\s)\s*/i;
const PLACEHOLDER =
  /^(?:unknown(?: artist)?|artista desconocido|various artists)$/;
const EDITION = /\b(?:remix(?:es|ed)?|vip|live|acoustic|instrumental)\b/g;

const normalize = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

const parse = (title: string, artist: string) => {
  const featured: string[] = [];
  const keep = (_: string, names: string) => {
    featured.push(names);
    return '';
  };
  const clean = title
    .replace(NOISE, '')
    .replace(FEAT_GROUP, keep)
    .replace(FEAT_TAIL, keep)
    .trim();
  const names = [artist.replace(NOISE, ''), ...featured]
    .flatMap((part) => part.split(ARTIST_SEPARATOR))
    .map((part) => part.trim())
    .filter((part) => normalize(part));
  const artists = [...new Set(names.map(normalize))].sort().join('|');
  if (!normalize(clean) || !artists || PLACEHOLDER.test(normalize(artist))) {
    return null;
  }
  return {
    title: normalize(clean),
    artists,
    term: [...names, clean].join(' '),
  };
};

/** Lo único que se envía; null si no hay título y artista de verdad. */
export const searchTerm = (song: LocalNowPlaying) =>
  parse(song.title, song.artist)?.term.slice(0, 200) ?? null;

const artworkUrl = (value: unknown) => {
  if (typeof value !== 'string') return null;
  const big = value.replace(/\/\d+x\d+bb\.(jpg|png)$/, '/512x512bb.$1');
  try {
    const url = new URL(big);
    return url.protocol === 'https:' &&
      IMAGE_HOST.test(url.hostname) &&
      !url.port &&
      !url.username &&
      !url.password &&
      url.href.length <= 256
      ? url.href
      : null;
  } catch {
    return null;
  }
};

/** La carátula del resultado que coincide sin dudas, o null. */
export const pickArtwork = (
  song: LocalNowPlaying,
  results: unknown,
): string | null => {
  const wanted = parse(song.title, song.artist);
  if (!wanted || !Array.isArray(results)) return null;
  const local = normalize(`${song.title} ${song.album}`);
  const album = normalize(song.album);
  const durationMs = song.duration * 1000;
  let best: { url: string; score: number } | null = null;

  for (const item of results as Record<string, unknown>[]) {
    const { trackName, artistName, collectionName, trackTimeMillis } =
      item ?? {};
    if (typeof trackName !== 'string' || typeof artistName !== 'string') {
      continue;
    }
    const found = parse(trackName, artistName);
    if (found?.title !== wanted.title || found.artists !== wanted.artists) {
      continue;
    }
    if (
      song.duration > 0 &&
      typeof trackTimeMillis === 'number' &&
      Math.abs(trackTimeMillis - durationMs) > 5000
    ) {
      continue;
    }
    // Un recopilatorio de remixes o directos no es la carátula del original.
    const collection = normalize(
      typeof collectionName === 'string' ? collectionName : '',
    );
    if (collection.match(EDITION)?.some((word) => !local.includes(word))) {
      continue;
    }
    const url = artworkUrl(item.artworkUrl100);
    if (!url) continue;
    const score =
      album && collection === album ? 2 : / single$/.test(collection) ? 1 : 0;
    if (!best || score > best.score) best = { url, score };
  }
  return best?.url ?? null;
};

const cacheKey = (song: LocalNowPlaying) => {
  const parsed = parse(song.title, song.artist);
  return parsed
    ? createHash('sha256')
        .update(
          JSON.stringify([
            parsed.title,
            parsed.artists,
            Math.round(song.duration),
          ]),
        )
        .digest('hex')
    : '';
};

/** [enlace, o '' si no se encontró; momento en que se supo] */
type Entry = [string, number];

const readCache = (file: string) => {
  const cache = new Map<string, Entry>();
  try {
    const stored = JSON.parse(readFileSync(file, 'utf8')) as Record<
      string,
      Entry
    >;
    for (const [key, [url, at]] of Object.entries(stored)) {
      if (typeof at === 'number' && (url === '' || artworkUrl(url) === url)) {
        cache.set(key, [url, at]);
      }
    }
  } catch {
    // Sin archivo o dañado: se empieza de cero.
    cache.clear();
  }
  return cache;
};

const readLimited = async (response: Response) => {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body!) {
    size += chunk.byteLength;
    if (size > MAX_BYTES) throw new Error('response too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
};

export interface CoverDeps {
  fetch(url: string, init: RequestInit): Promise<Response>;
  /** Caché en disco: solo hashes y enlaces de Apple. */
  file: string;
  /** Plugin, etiquetas y opción activos: se puede mostrar la carátula. */
  wanted(): boolean;
  connected(): boolean;
  /** La canción local que suena ahora. */
  current(): LocalNowPlaying | null;
  /** Llegó la carátula de la canción en curso. */
  onFound(): void;
  delayMs?: number;
  gapMs?: number;
  pauseMs?: number;
  timeoutMs?: number;
}

export const createCoverFinder = (deps: CoverDeps) => {
  const {
    delayMs = 2000,
    gapMs = 3000,
    pauseMs = 5 * 60 * 1000,
    timeoutMs = 5000,
  } = deps;
  let cache: Map<string, Entry> | undefined;
  let pending = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  let controller: AbortController | undefined;
  let lastRequest = 0;
  let pausedUntil = 0;

  const cancel = () => {
    pending = '';
    clearTimeout(timer);
    controller?.abort();
    controller = undefined;
  };

  const cached = (key: string) => {
    cache ??= readCache(deps.file);
    const entry = cache.get(key);
    if (!entry) return undefined;
    const ttl = entry[0] ? FOUND_TTL : MISSING_TTL;
    return Date.now() - entry[1] < ttl ? entry : undefined;
  };

  const save = (key: string, url: string) => {
    cache ??= readCache(deps.file);
    cache.delete(key);
    cache.set(key, [url, Date.now()]);
    for (const old of cache.keys()) {
      if (cache.size <= MAX_ENTRIES) break;
      cache.delete(old);
    }
    try {
      writeFileSync(
        `${deps.file}.tmp`,
        JSON.stringify(Object.fromEntries(cache)),
      );
      renameSync(`${deps.file}.tmp`, deps.file);
    } catch {
      // Sin disco, la caché queda en memoria.
    }
  };

  const search = async (key: string) => {
    const song = deps.current();
    if (
      !song ||
      song.paused ||
      !deps.wanted() ||
      !deps.connected() ||
      cacheKey(song) !== key
    ) {
      pending = '';
      return;
    }
    const own = new AbortController();
    controller = own;
    lastRequest = Date.now();
    try {
      const query = new URLSearchParams({
        term: searchTerm(song)!,
        media: 'music',
        entity: 'song',
        limit: '15',
      });
      const response = await deps.fetch(`${ENDPOINT}?${query.toString()}`, {
        credentials: 'omit',
        redirect: 'error',
        headers: { 'User-Agent': 'Mozilla/5.0', 'Accept-Language': 'en' },
        signal: AbortSignal.any([own.signal, AbortSignal.timeout(timeoutMs)]),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const { results } = JSON.parse(await readLimited(response)) as {
        results?: unknown;
      };
      if (own.signal.aborted) return;
      if (!Array.isArray(results)) throw new Error('unexpected response');
      const url = pickArtwork(song, results);
      pending = '';
      save(key, url ?? '');
      if (url) deps.onFound();
    } catch {
      if (own.signal.aborted) return;
      // 403, 429 o sin red: no se insiste ni se anota como «no encontrada».
      pausedUntil = Date.now() + pauseMs;
      pending = '';
    }
  };

  /** El enlace ya conocido; si no lo hay, lo busca y avisa con onFound. */
  const coverFor = (song: LocalNowPlaying | null): string | undefined => {
    const key = song && deps.wanted() ? cacheKey(song) : '';
    if (!song || !key) {
      cancel();
      return undefined;
    }
    const entry = cached(key);
    if (entry || song.paused || !deps.connected()) {
      cancel();
      return entry?.[0] || undefined;
    }
    if (pending === key) return undefined;
    cancel();
    if (Date.now() < pausedUntil) return undefined;
    pending = key;
    timer = setTimeout(
      () => {
        search(key).catch(() => {});
      },
      Math.max(delayMs, lastRequest + gapMs - Date.now()),
    );
    return undefined;
  };

  return { coverFor, cancel };
};

/**
 * La canción local que suena, para los consumidores que sí deben verla
 * (notificación, Discord, MPRIS, Touch Bar y bandeja). No pasa por song-info:
 * scrobbler, letras, API local, amuse, tuna-obs y lumiastream no la reciben.
 */
export interface LocalNowPlaying {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  elapsed: number;
  paused: boolean;
  shuffle: boolean;
  repeat: 'off' | 'all' | 'one';
}

type Listener = (song: LocalNowPlaying | null) => void;

const listeners = new Set<Listener>();
let current: LocalNowPlaying | null = null;

const text = (value: unknown) =>
  typeof value === 'string' ? value.slice(0, 1024) : '';
const seconds = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;

export const parseLocalNowPlaying = (
  value: unknown,
): LocalNowPlaying | null => {
  if (!value || typeof value !== 'object') return null;
  const song = value as Record<string, unknown>;
  if (typeof song.id !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(song.id))
    return null;
  return {
    id: song.id,
    title: text(song.title),
    artist: text(song.artist),
    album: text(song.album),
    duration: seconds(song.duration),
    elapsed: seconds(song.elapsed),
    paused: song.paused === true,
    shuffle: song.shuffle === true,
    repeat: song.repeat === 'all' || song.repeat === 'one' ? song.repeat : 'off',
  };
};

export const getLocalPlayback = () => current;

export const setLocalPlayback = (value: unknown) => {
  const next = parseLocalNowPlaying(value);
  if (!next && !current) return;
  current = next;
  for (const listener of listeners) listener(current);
};

export const onLocalPlayback = (listener: Listener) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

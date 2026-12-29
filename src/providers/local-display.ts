import type { LocalNowPlaying } from './local-playback';

/**
 * Bandeja y Touch Bar: enseñan lo local mientras manda y, al parar, vuelven a
 * la canción de YouTube o se limpian si aún no hubo ninguna.
 */
export const followLocalDisplay = <Song>({
  subscribe,
  youtube,
  showLocal,
  showYoutube,
  clear,
}: {
  subscribe: (listener: (song: LocalNowPlaying | null) => void) => unknown;
  youtube: () => Song | null;
  showLocal: (song: LocalNowPlaying) => void;
  showYoutube: (song: Song) => void;
  clear: () => void;
}) => {
  let shown = '';
  subscribe((song) => {
    const key = song ? `${song.id}:${String(song.paused)}` : '';
    if (key === shown) return;
    shown = key;
    if (song) return showLocal(song);
    const previous = youtube();
    if (previous) showYoutube(previous);
    else clear();
  });
};

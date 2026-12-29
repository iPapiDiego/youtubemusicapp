import { projectLocalSong } from '@/plugins/local-music/privacy';

import type { LocalNowPlaying } from '@/providers/local-playback';
import type { MediaType, SongInfo } from '@/providers/song-info';

/** El logo de la app, ya público en el repositorio. Nunca el archivo local. */
const LOGO_URL =
  'https://raw.githubusercontent.com/iPapiDiego/youtubemusicapp/main/assets/icon.png';

/**
 * La canción local tal como la ve Discord: sin enlaces ni rutas. Con
 * `showTags` apagado, solo «Música local».
 */
export const discordLocalActivity = (
  song: LocalNowPlaying | null,
  showTags: boolean,
  /** Enlace público de la carátula, si se encontró (ver cover-search). */
  cover?: string,
): SongInfo | null => {
  if (!song) return null;
  const generic = projectLocalSong('discord', {
    track: {
      id: song.id,
      title: song.title,
      artist: song.artist,
      album: song.album,
      duration: song.duration,
      format: 'mp3',
      available: true,
    },
    isPaused: song.paused,
    elapsedSeconds: song.elapsed,
  });
  if (!generic) return null;
  return {
    ...generic,
    ...(showTags
      ? {
          title: song.title,
          artist: song.artist,
          album: song.album || undefined,
          imageSrc: cover ?? LOGO_URL,
        }
      : undefined),
    // Solo para notar el cambio de canción; no forma parte de la actividad.
    videoId: `local:${song.id}`,
    views: 0,
    mediaType: 'AUDIO' as MediaType,
  };
};

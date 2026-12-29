import type { LocalNowPlaying } from '../../providers/local-playback';

/** Lo que se usa del reproductor de mpris-service. */
export interface MprisPlayerLike {
  metadata: object;
  playbackStatus: string;
  loopStatus: string;
  shuffle: boolean;
  canGoNext: boolean;
  canGoPrevious: boolean;
  setLoopStatus(value: string): void;
  setPlaybackStatus(value: string): void;
  setPosition(value: number): void;
}

const LOOP = { off: 'None', all: 'Playlist', one: 'Track' } as const;
// Orden del ciclo del botón de repetir.
const LOOPS: string[] = Object.values(LOOP);
const micro = (seconds: number) => Math.round(seconds * 1e6);

/** MPRIS mientras manda lo local; al parar, deja lo que había. */
export const createMprisLocal = (
  player: MprisPlayerLike,
  objectPath: (trackId: string) => string,
  trackId: (id: string) => string = (id) => `Track/local_${id}`,
) => {
  let saved:
    | {
        metadata: object;
        status: string;
        loop: string;
        shuffle: boolean;
        next: boolean;
        previous: boolean;
      }
    | undefined;
  let shownTrack = '';
  let shownLoop = '';

  return {
    /** `restoreYoutube` devuelve `false` si YouTube nunca sonó. */
    apply(song: LocalNowPlaying | null, restoreYoutube?: () => boolean) {
      if (!song) {
        if (!saved) return;
        const previous = saved;
        saved = undefined;
        shownTrack = shownLoop = '';
        player.setLoopStatus(previous.loop);
        player.shuffle = previous.shuffle;
        if (restoreYoutube?.()) return;
        player.metadata = previous.metadata;
        player.setPosition(0);
        player.setPlaybackStatus(previous.status);
        player.canGoNext = previous.next;
        player.canGoPrevious = previous.previous;
        return;
      }
      saved ??= {
        metadata: player.metadata ?? {},
        status: player.playbackStatus ?? 'Stopped',
        loop: player.loopStatus ?? 'None',
        shuffle: player.shuffle ?? false,
        next: player.canGoNext,
        previous: player.canGoPrevious,
      };
      if (shownTrack !== `${song.id}:${song.duration}`) {
        shownTrack = `${song.id}:${song.duration}`;
        player.metadata = {
          'mpris:length': micro(song.duration),
          'mpris:trackid': objectPath(trackId(song.id)),
          'xesam:title': song.title,
          'xesam:artist': [song.artist],
          ...(song.album ? { 'xesam:album': song.album } : undefined),
        };
        player.canGoNext = true;
        player.canGoPrevious = true;
      }
      if (shownLoop !== `${song.repeat}:${String(song.shuffle)}`) {
        shownLoop = `${song.repeat}:${String(song.shuffle)}`;
        player.setLoopStatus(LOOP[song.repeat]);
        player.shuffle = song.shuffle;
      }
      player.setPosition(micro(song.elapsed));
      player.setPlaybackStatus(song.paused ? 'Paused' : 'Playing');
    },
    /** Pasos del botón de repetir para llegar a `status`; `null`: manda YouTube. */
    repeatSteps(status: string): number | null {
      if (!saved) return null;
      return (LOOPS.indexOf(status) - LOOPS.indexOf(player.loopStatus) + 3) % 3;
    },
    /** `false`: se guarda para después, ahora se muestra lo local. */
    youtubeLoop(status: string): boolean {
      if (saved) saved.loop = status;
      return !saved;
    },
    youtubeShuffle(value: boolean): boolean {
      if (saved) saved.shuffle = value;
      return !saved;
    },
  };
};

import type { LocalPlaybackState, SongConsumer, GenericSong } from './types';

export const projectLocalSong = (
  consumer: SongConsumer,
  state: LocalPlaybackState,
): GenericSong | null =>
  consumer === 'discord'
    ? {
        title: 'Música local',
        artist: '',
        videoId: '',
        isPaused: state.isPaused,
        elapsedSeconds: state.elapsedSeconds,
        songDuration: state.track.duration,
      }
    : null;

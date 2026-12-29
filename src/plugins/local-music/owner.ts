import type { OwnerDeps, PlaybackOwner, PlaybackSource } from './types';

export const createPlaybackOwner = (deps: OwnerDeps): PlaybackOwner => {
  let current: PlaybackSource = 'youtube';
  let pending: string | undefined;
  const start = (id: string) => {
    pending = undefined;
    current = 'local';
    deps.local.play(id);
  };
  return {
    current: () => current,
    playLocal: (id) => {
      if (current === 'local' || deps.youtube.isPaused()) start(id);
      else {
        const wasPending = pending !== undefined;
        pending = id;
        if (!wasPending) deps.youtube.pause();
      }
    },
    youtubeStateChanged: (paused) => {
      if (paused && pending !== undefined) start(pending);
      else if (!paused && current === 'local') {
        pending = undefined;
        deps.local.pause();
        current = 'youtube';
      }
    },
    play: () => deps[current].play(),
    pause: () => {
      if (pending !== undefined) pending = undefined;
      else deps[current].pause();
    },
    next: () => deps[current].next(),
    previous: () => deps[current].previous(),
    seekTo: (seconds) => deps[current].seekTo(seconds),
  };
};

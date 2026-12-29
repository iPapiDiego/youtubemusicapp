import { installMediaSessionGuard, startPlayer, stopPlayer } from './player';

import type { MusicPlayer } from '@/types/music-player';

export const renderer = {
  start() {
    installMediaSessionGuard();
  },
  onPlayerApiReady(api: MusicPlayer) {
    startPlayer(api);
  },
  stop() {
    stopPlayer();
  },
};

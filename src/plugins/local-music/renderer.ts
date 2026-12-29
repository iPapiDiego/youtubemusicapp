import { installMediaSessionGuard, startPlayer, stopPlayer } from './player';
import { startView, stopView } from './view';

import type { MusicPlayer } from '@/types/music-player';

export const renderer = {
  start() {
    installMediaSessionGuard();
  },
  onPlayerApiReady(api: MusicPlayer) {
    startPlayer(api);
    startView();
  },
  stop() {
    stopView();
    stopPlayer();
  },
};

import musicPlayerIcon from '@assets/icon.png?asset&asarUnpack';
import { nativeImage, type NativeImage, TouchBar } from 'electron';

import { t } from '@/i18n';
import { followLocalDisplay } from '@/providers/local-display';
import { getLocalPlayback, onLocalPlayback } from '@/providers/local-playback';
import { getSongControls } from '@/providers/song-controls';
import {
  getCurrentSongInfo,
  registerCallback,
  type SongInfo,
  SongInfoEvent,
} from '@/providers/song-info';
import { Platform } from '@/types/plugins';
import { createPlugin } from '@/utils';

export default createPlugin({
  name: () => t('plugins.touchbar.name'),
  description: () => t('plugins.touchbar.description'),
  restartNeeded: true,
  platform: Platform.macOS,
  config: {
    enabled: true,
  },
  backend({ window }) {
    const {
      TouchBarButton,
      TouchBarLabel,
      TouchBarSpacer,
      TouchBarSegmentedControl,
      TouchBarScrubber,
    } = TouchBar;

    // Songtitle label
    const songTitle = new TouchBarLabel({
      label: '',
    });
    // This will store the song controls once available
    let controls: (() => void)[] = [];

    // This will store the song image once available
    const songImage: {
      icon?: NativeImage;
    } = {};

    // Pause/play button
    const pausePlayButton = new TouchBarButton({});

    // The song control buttons (control functions are in the same order)
    const buttons = new TouchBarSegmentedControl({
      mode: 'buttons',
      segments: [
        new TouchBarButton({
          label: '⏮',
        }),
        pausePlayButton,
        new TouchBarButton({
          label: '⏭',
        }),
        new TouchBarButton({
          label: '👎',
        }),
        new TouchBarButton({
          label: '👍',
        }),
      ],
      change: (i) => controls[i](),
    });

    // This is the touchbar object, this combines everything with proper layout
    const touchBar = new TouchBar({
      items: [
        new TouchBarScrubber({
          items: [songImage, songTitle],
          continuous: false,
        }),
        new TouchBarSpacer({
          size: 'flexible',
        }),
        buttons,
      ],
    });

    const { playPause, next, previous, dislike, like } =
      getSongControls(window);

    // If the page is ready, register the callback
    window.once('ready-to-show', () => {
      controls = [previous, playPause, next, dislike, like];

      const show = (title: string, paused?: boolean, image?: NativeImage | null) => {
        // Set the song title
        songTitle.label = title;

        // Changes the pause button if paused
        pausePlayButton.label = paused ? '▶️' : '⏸';

        // Get image source
        songImage.icon = (
          image ? image : nativeImage.createFromPath(musicPlayerIcon)
        ).resize({ height: 23 });

        window.setTouchBar(touchBar);
      };
      const showYoutube = (songInfo: SongInfo) =>
        show(songInfo.title, songInfo.isPaused, songInfo.image);

      // Register the callback
      registerCallback((songInfo, event) => {
        if (event === SongInfoEvent.TimeChanged || getLocalPlayback()) return;
        // Song information changed, so lets update the touchBar
        showYoutube(songInfo);
      });

      followLocalDisplay({
        subscribe: onLocalPlayback,
        youtube: getCurrentSongInfo,
        showLocal: (song) => show(song.title, song.paused),
        showYoutube,
        // Como al arrancar, antes de la primera canción.
        clear: () => window.setTouchBar(null),
      });
    });
  },
});

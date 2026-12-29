import { app } from 'electron';

import { projectLocalSong } from '@/plugins/local-music/privacy';
import { getLocalPlayback, onLocalPlayback } from '@/providers/local-playback';
import {
  getCurrentSongInfo,
  MediaType,
  registerCallback,
  type SongInfo,
  unregisterCallback,
} from '@/providers/song-info';
import { createBackend } from '@/utils';

import { DiscordService } from './discord-service';
import { createPresenceLifecycle } from './presence-lifecycle';

import type { DiscordPluginConfig } from './index';

export let discordService = null as DiscordService | null;

const presence = createPresenceLifecycle();

/** Solo «Música local»: ni título, ni artista, ni carátula, ni enlace. */
const discordLocalSong = (): SongInfo | null => {
  const song = getLocalPlayback();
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
  return generic && { ...generic, views: 0, mediaType: MediaType.Audio };
};

export const backend = createBackend<
  {
    config?: DiscordPluginConfig;
  },
  DiscordPluginConfig
>({
  async start(ctx) {
    // Get initial configuration from the context
    const config = await ctx.getConfig();
    discordService = new DiscordService(ctx.window, config);

    presence.start({
      service: discordService,
      enabled: config.enabled,
      showErrorDialog: !config.autoReconnect,
      songs: {
        register: registerCallback,
        unregister: unregisterCallback,
        current: getCurrentSongInfo,
      },
      local: {
        current: discordLocalSong,
        subscribe: onLocalPlayback,
      },
      app,
      ipc: ctx.ipc,
    });
  },

  stop() {
    presence.stop();
  },

  onConfigChange(newConfig) {
    discordService?.onConfigChange(newConfig);

    const currentlyConnected = discordService?.isConnected() ?? false;
    if (newConfig.enabled && !currentlyConnected) {
      discordService?.connect(!newConfig.autoReconnect);
    } else if (!newConfig.enabled && currentlyConnected) {
      discordService?.disconnect();
    }
  },
});

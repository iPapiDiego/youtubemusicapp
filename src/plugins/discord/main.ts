import { app } from 'electron';

import {
  getCurrentSongInfo,
  registerCallback,
  unregisterCallback,
} from '@/providers/song-info';
import { createBackend } from '@/utils';

import { DiscordService } from './discord-service';
import { createPresenceLifecycle } from './presence-lifecycle';

import type { DiscordPluginConfig } from './index';

export let discordService = null as DiscordService | null;

const presence = createPresenceLifecycle();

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

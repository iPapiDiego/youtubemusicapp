import path from 'node:path';

import { app, session } from 'electron';

import { getLocalPlayback, onLocalPlayback } from '@/providers/local-playback';
import {
  getCurrentSongInfo,
  registerCallback,
  unregisterCallback,
} from '@/providers/song-info';
import { createBackend } from '@/utils';

import { createCoverFinder } from './cover-search';
import { DiscordService } from './discord-service';
import { discordLocalActivity } from './local-song';
import { createPresenceLifecycle } from './presence-lifecycle';

import type { DiscordPluginConfig } from './index';

export let discordService = null as DiscordService | null;

const presence = createPresenceLifecycle();
let covers: ReturnType<typeof createCoverFinder> | undefined;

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
    covers = createCoverFinder({
      // Sesión propia en memoria: sin las cookies ni los filtros de la app.
      fetch: (url, init) =>
        session
          .fromPartition('discord-cover', { cache: false })
          .fetch(url, init),
      file: path.join(app.getPath('userData'), 'discord-covers.json'),
      wanted: () => {
        const current = discordService?.config;
        return (
          !!current?.enabled &&
          current.showLocalTags !== false &&
          current.showLocalCover !== false
        );
      },
      connected: () => discordService?.isConnected() ?? false,
      current: getLocalPlayback,
      onFound: () => discordService?.refresh(),
    });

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
        current: () => {
          const song = getLocalPlayback();
          return discordLocalActivity(
            song,
            discordService?.config?.showLocalTags !== false,
            covers?.coverFor(song),
          );
        },
        subscribe: onLocalPlayback,
      },
      app,
      ipc: ctx.ipc,
    });
  },

  stop() {
    covers?.cancel();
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
    // Activa la búsqueda o cancela la pendiente según las opciones nuevas.
    covers?.coverFor(getLocalPlayback());
  },
});

import { deepmerge } from 'deepmerge-ts';
import { type BrowserWindow } from 'electron';
import { allPlugins, loadMainPlugin, mainPluginNames } from 'virtual:plugins';

import * as config from '@/config';
import { t } from '@/i18n';
import { ipcMain } from '@/security/main-ipc';
import { LoggerPrefix, startPlugin, stopPlugin } from '@/utils';

import { canUnloadBackend, createPluginIpcRegistry } from './plugin-ipc';

import type { BackendContext } from '@/types/contexts';
import type { PluginConfig, PluginDef } from '@/types/plugins';

const pluginIpc = createPluginIpcRegistry({
  handle: (channel, listener: Parameters<typeof ipcMain.handle>[1]) =>
    ipcMain.handle(channel, listener),
  on: (channel, listener: Parameters<typeof ipcMain.on>[1]) =>
    ipcMain.on(channel, listener),
  removeHandler: (channel) => ipcMain.removeHandler(channel),
});

const loadedPluginMap: Record<
  string,
  PluginDef<unknown, unknown, unknown>
> = {};

const createContext = (
  id: string,
  win: BrowserWindow,
): BackendContext<PluginConfig> => {
  const ipc = pluginIpc.forPlugin(id);

  return {
    getConfig: async () =>
      deepmerge(
        (await allPlugins())[id].config ?? { enabled: false },
        config.get(`plugins.${id}`) ?? {},
      ) as PluginConfig,
    setConfig: async (newConfig) => {
      config.setPartial(
        `plugins.${id}`,
        newConfig,
        (await allPlugins())[id].config,
      );
    },

    ipc: {
      send: (event: string, ...args: unknown[]) => {
        win.webContents.send(event, ...args);
      },
      handle: (event: string, listener: CallableFunction) => {
        // oxlint-disable-next-line typescript/no-unsafe-return,typescript/no-unsafe-call
        ipc.handle(event, (_, ...args: unknown[]) => listener(...args));
      },
      on: (event: string, listener: CallableFunction) =>
        ipc.on(event, (_, ...args: unknown[]) => {
          // oxlint-disable-next-line typescript/no-unsafe-call
          listener(...args);
        }),
      removeHandler: (event: string) => {
        ipc.removeHandler(event);
      },
    },

    window: win,
  };
};

export const forceUnloadMainPlugin = async (
  id: string,
  win: BrowserWindow,
): Promise<void> => {
  const plugin = loadedPluginMap[id];
  if (!plugin) return;

  try {
    const hasStopped = await stopPlugin(id, plugin, {
      ctx: 'backend',
      context: createContext(id, win),
    });
    if (canUnloadBackend(hasStopped, plugin)) {
      pluginIpc.dispose(id);
      delete loadedPluginMap[id];
      console.log(
        LoggerPrefix,
        t('common.console.plugins.unloaded', { pluginName: id }),
      );
      return;
    } else {
      const message = t('common.console.plugins.unload-failed', {
        pluginName: id,
      });
      console.log(LoggerPrefix, message);
      return Promise.reject(new Error(message));
    }
  } catch (err) {
    console.error(
      LoggerPrefix,
      t('common.console.plugins.unload-failed', { pluginName: id }),
    );
    console.trace(err);
    return Promise.reject(err as Error);
  }
};

export const forceLoadMainPlugin = async (
  id: string,
  win: BrowserWindow,
): Promise<void> => {
  const plugin = await loadMainPlugin(id);
  if (!plugin) return;

  const rollbackIpc = pluginIpc.mark(id);
  try {
    const hasStarted = await startPlugin(id, plugin, {
      ctx: 'backend',
      context: createContext(id, win),
    });
    if (
      hasStarted ||
      (hasStarted === null &&
        typeof plugin.backend !== 'function' &&
        plugin.backend)
    ) {
      loadedPluginMap[id] = plugin;
    } else {
      rollbackIpc();
      const message = t('common.console.plugins.load-failed', {
        pluginName: id,
      });
      console.log(LoggerPrefix, message);
      return Promise.reject(new Error(message));
    }
  } catch (err) {
    rollbackIpc();
    console.error(
      LoggerPrefix,
      t('common.console.plugins.initialize-failed', { pluginName: id }),
    );
    console.trace(err);
    return Promise.reject(err as Error);
  }
};

export const loadAllMainPlugins = async (win: BrowserWindow) => {
  console.log(LoggerPrefix, t('common.console.plugins.load-all'));
  const pluginConfigs = config.plugins.getPlugins();
  const queue: Promise<void>[] = [];

  for (const plugin of mainPluginNames) {
    const savedConfig = pluginConfigs[plugin];
    if (savedConfig?.enabled === false) {
      if (loadedPluginMap[plugin]) {
        queue.push(forceUnloadMainPlugin(plugin, win));
      }
      continue;
    }

    queue.push(
      loadMainPlugin(plugin).then((pluginDef) => {
        if (!pluginDef) return;
        const mergedConfig = deepmerge(pluginDef.config, savedConfig ?? {});
        if (mergedConfig.enabled) {
          return forceLoadMainPlugin(plugin, win);
        } else if (loadedPluginMap[plugin]) {
          return forceUnloadMainPlugin(plugin, win);
        }
        return undefined;
      }),
    );
  }

  await Promise.allSettled(queue);
};

export const unloadAllMainPlugins = async (win: BrowserWindow) => {
  for (const id of Object.keys(loadedPluginMap)) {
    await forceUnloadMainPlugin(id, win);
  }
};

export const getLoadedMainPlugin = (
  id: string,
): PluginDef<unknown, unknown, unknown> | undefined => {
  return loadedPluginMap[id];
};

export const getAllLoadedMainPlugins = () => {
  return loadedPluginMap;
};

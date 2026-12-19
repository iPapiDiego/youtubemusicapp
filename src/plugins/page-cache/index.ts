import { ipcRenderer, webFrame, type IpcRendererEvent } from 'electron';

import { t } from '@/i18n';
import { createPlugin } from '@/utils';

import { installPageCache } from './runtime';

export interface PageCacheConfig {
  enabled: boolean;
  prefetch: boolean;
}

type ConfigChangedListener = (
  event: IpcRendererEvent,
  id: string,
  config?: Partial<PageCacheConfig>,
) => void;

let configListener: ConfigChangedListener | null = null;

const executeInMainWorld = async (script: string): Promise<void> => {
  try {
    await webFrame.executeJavaScript(script);
  } catch (error: unknown) {
    console.warn('[PageCache]', error);
  }
};

const buildInstallScript = (prefetch: boolean): string => `(() => {
  try {
    (${installPageCache.toString()})(undefined, ${JSON.stringify({ prefetch })});
    return true;
  } catch (error) {
    console.warn('[PageCache] install failed', error);
    return false;
  }
})();`;

export default createPlugin({
  name: () => t('plugins.page-cache.name'),
  description: () => t('plugins.page-cache.description'),
  restartNeeded: false,
  config: {
    enabled: true,
    prefetch: true,
  },
  menu: async ({ getConfig, setConfig, window }) => {
    const config = await getConfig();

    return [
      {
        label: t('plugins.page-cache.menu.prefetch'),
        type: 'checkbox',
        checked: config.prefetch !== false,
        click(item) {
          setConfig({ prefetch: item.checked });
        },
      },
      { type: 'separator' },
      {
        label: t('plugins.page-cache.menu.clear-cache'),
        click() {
          window.webContents
            .executeJavaScript(
              'window.__pageCacheControl && window.__pageCacheControl.clearCache()',
            )
            .catch(() => undefined);
        },
      },
    ];
  },
  preload: {
    async start({ getConfig }) {
      const config = await getConfig();
      await executeInMainWorld(buildInstallScript(config.prefetch !== false));
      if (configListener) {
        ipcRenderer.removeListener('config-changed', configListener);
        configListener = null;
      }
      const listener: ConfigChangedListener = (_event, id, newConfig) => {
        if (id !== 'page-cache' || !newConfig) return;
        const prefetch = newConfig.prefetch !== false;
        executeInMainWorld(
          `window.__pageCacheControl && window.__pageCacheControl.setPrefetch(${prefetch ? 'true' : 'false'})`,
        );
      };
      configListener = listener;
      ipcRenderer.on('config-changed', listener);
    },
    stop() {
      if (configListener) {
        ipcRenderer.removeListener('config-changed', configListener);
        configListener = null;
      }
      executeInMainWorld(
        'window.__pageCacheControl && window.__pageCacheControl.dispose()',
      );
    },
  },
});

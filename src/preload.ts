import {
  contextBridge,
  ipcRenderer,
  type IpcRendererEvent,
  webFrame,
} from 'electron';
import is from 'electron-is';

import {
  FULLSCREEN_VIDEO_PORT,
  FULLSCREEN_VIDEO_PORT_MESSAGE,
  FULLSCREEN_VIDEO_PORT_REQUEST,
  FULLSCREEN_WINDOW_CLOSED,
  FULLSCREEN_WINDOW_CLOSED_MESSAGE,
  FULLSCREEN_WINDOW_VISIBILITY,
  FULLSCREEN_WINDOW_VISIBILITY_MESSAGE,
} from '@/fullscreen-lyrics-window/channels';
import { loadI18n, setLanguage } from '@/i18n';
import { isTrustedIpcSenderUrl } from '@/security/policy';
import { exposeRendererIpcBridge } from '@/security/renderer-bridge';

import * as config from './config';
import {
  forceLoadPreloadPlugin,
  forceUnloadPreloadPlugin,
  loadAllPreloadPlugins,
} from './loader/preload';

const readableConfigKeys = new Set([
  'options.customFonts',
  'options.hideMenu',
  'options.language',
  'options.likeButtons',
  'options.removeUpgradeButton',
  'options.startingPage',
  'options.startPaused',
  'options.swapLikeButtonsOrder',
  'plugins.transparent-player.opacity',
]);

const exposeRendererConfig = () => {
  contextBridge.exposeInMainWorld('mainConfig', {
    get: (key: Parameters<typeof config.get>[0]) =>
      readableConfigKeys.has(key) ? config.get(key) : undefined,
    plugins: {
      getPlugins: () =>
        Object.fromEntries(
          Object.entries(config.plugins.getPlugins() ?? {}).map(
            ([id, options]) => [
              id,
              typeof options?.enabled === 'boolean'
                ? { enabled: options.enabled }
                : {},
            ],
          ),
        ),
      isEnabled: config.plugins.isEnabled,
      setOptions: (id: string, options: { hideVideo?: boolean }) => {
        if (id === 'video-toggle' && typeof options?.hideVideo === 'boolean') {
          config.plugins.setOptions(id, { hideVideo: options.hideVideo });
        }
      },
    },
  });
};

function initializeMusicPreload() {
  const markElectronHost = (): void => {
    document.documentElement?.setAttribute('data-electron-host', '');
  };
  if (document.documentElement) markElectronHost();
  else
    document.addEventListener('readystatechange', markElectronHost, {
      once: true,
    });

  // @ts-expect-error dummy
  globalThis.customElements = { define() {} };

  // El adaptador va en el HTML estático de YouTube Music, así que aparece
  // antes de DOMContentLoaded: pasado ese punto el observador global ya no
  // tiene nada que buscar y se desconecta (si no, vigilaría todo el documento
  // durante toda la sesión).
  const removeEs5Adapter = (mutations: MutationRecord[]): boolean => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        const elem = node as HTMLElement;
        if (elem.tagName !== 'SCRIPT') continue;

        const script = elem as HTMLScriptElement;
        if (
          !script
            .getAttribute('src')
            ?.endsWith('custom-elements-es5-adapter.js')
        )
          continue;

        script.remove();
        return true;
      }
    }
    return false;
  };
  const adapterObserver = new MutationObserver((mutations, observer) => {
    if (removeEs5Adapter(mutations)) observer.disconnect();
  });
  adapterObserver.observe(document, { subtree: true, childList: true });
  const stopAdapterObserver = () => {
    removeEs5Adapter(adapterObserver.takeRecords());
    adapterObserver.disconnect();
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', stopAdapterObserver, {
      once: true,
    });
  } else {
    stopAdapterObserver();
  }

  loadI18n().then(async () => {
    await setLanguage(config.get('options.language') ?? 'en');
    await loadAllPreloadPlugins();
  });

  const getFullscreenPostOrigin = (): string =>
    window.location.origin && window.location.origin !== 'null'
      ? window.location.origin
      : '*';

  const onFullscreenPortRequest = (event: MessageEvent<{ type?: string }>) => {
    if (
      event.source !== window ||
      event.data?.type !== FULLSCREEN_VIDEO_PORT_MESSAGE
    ) {
      return;
    }
    ipcRenderer.send(FULLSCREEN_VIDEO_PORT_REQUEST);
  };
  const onFullscreenVideoPort = (event: IpcRendererEvent) => {
    window.postMessage(
      { type: 'blfw-video-port' },
      getFullscreenPostOrigin(),
      event.ports,
    );
  };
  const onFullscreenWindowClosed = () => {
    window.postMessage(
      { type: FULLSCREEN_WINDOW_CLOSED_MESSAGE },
      getFullscreenPostOrigin(),
    );
  };
  const onFullscreenWindowVisibility = (
    _event: IpcRendererEvent,
    visible: unknown,
  ) => {
    window.postMessage(
      {
        type: FULLSCREEN_WINDOW_VISIBILITY_MESSAGE,
        visible: visible === true,
      },
      getFullscreenPostOrigin(),
    );
  };
  window.addEventListener('message', onFullscreenPortRequest);
  ipcRenderer.on(FULLSCREEN_VIDEO_PORT, onFullscreenVideoPort);
  ipcRenderer.on(FULLSCREEN_WINDOW_CLOSED, onFullscreenWindowClosed);
  ipcRenderer.on(FULLSCREEN_WINDOW_VISIBILITY, onFullscreenWindowVisibility);

  ipcRenderer.on('plugin:unload', async (_, id: string) => {
    await forceUnloadPreloadPlugin(id);
  });
  ipcRenderer.on('plugin:enable', async (_, id: string) => {
    await forceLoadPreloadPlugin(id);
  });

  exposeRendererConfig();
  contextBridge.exposeInMainWorld('electronIs', is);
  exposeRendererIpcBridge();
  contextBridge.exposeInMainWorld(
    'ELECTRON_RENDERER_URL',
    process.env.ELECTRON_RENDERER_URL,
  );

  // Fallback for the main-process request block: freeze the native WAAPI globals
  // in the main world at document-start so the legacy polyfill cannot replace
  // them, including copies served from the service-worker cache.
  const waapiLockScript = `(() => {
    const findDescriptor = (object, key) => {
      for (let target = object; target; target = Object.getPrototypeOf(target)) {
        const descriptor = Object.getOwnPropertyDescriptor(target, key);
        if (descriptor) return descriptor;
      }
    };
    const lock = (object, key) => {
      const descriptor = findDescriptor(object, key);
      if (!descriptor) return;
      try {
        Object.defineProperty(
          object,
          key,
          'get' in descriptor || 'set' in descriptor
            ? { get: descriptor.get, set: descriptor.set, enumerable: descriptor.enumerable, configurable: false }
            : { value: descriptor.value, writable: false, enumerable: descriptor.enumerable, configurable: false },
        );
      } catch {}
    };
    for (const key of [
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'getComputedStyle',
      'Animation',
      'KeyframeEffect',
      'AnimationEffect',
      'AnimationTimeline',
    ]) {
      lock(window, key);
    }
    for (const key of ['animate', 'getAnimations']) {
      lock(Element.prototype, key);
    }
    lock(Document.prototype, 'timeline');
    lock(document, 'timeline');
  })();`;

  if (config.get('options.disableWebAnimationsPolyfill') ?? true) {
    let lockPending = true;
    webFrame.executeJavaScript(waapiLockScript, true, () => {
      lockPending = false;
    });
    // HACK: Wait for the script to be executed
    while (lockPending);
  }

  const rendererScript = ipcRenderer.sendSync('get-renderer-script') as
    | [string | null, string]
    | null;
  if (!rendererScript) return;
  const [path, script] = rendererScript;
  let blocked = true;
  if (path) {
    webFrame.executeJavaScriptInIsolatedWorld(
      0,
      [
        {
          code: script,
          url: path,
        },
      ],
      true,
      () => (blocked = false),
    );
  } else {
    webFrame.executeJavaScript(script, true, () => (blocked = false));
  }

  // HACK: Wait for the script to be executed
  while (blocked);
}

if (process.isMainFrame) {
  const isMusicPage = isTrustedIpcSenderUrl(window.location.href);
  if (isMusicPage || window.location.protocol === 'file:') {
    contextBridge.exposeInMainWorld('reload', () =>
      ipcRenderer.send('peard:reload'),
    );
  }
  if (isMusicPage) initializeMusicPreload();
}

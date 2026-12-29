import {
  FULLSCREEN_WINDOW_NOTICE_STATE,
  FULLSCREEN_WINDOW_NOTICE_STATE_REQUEST,
  FULLSCREEN_WINDOW_OPEN,
} from '../fullscreen-lyrics-window/channels';
import {
  LOCAL_CHOOSE,
  LOCAL_REMOVE,
  LOCAL_SCAN,
  LOCAL_PAGE,
  LOCAL_STATE,
  LOCAL_LISTS,
  LOCAL_CHANGED,
  LOCAL_PLAYBACK,
  LOCAL_WANTED,
} from '../plugins/local-music/channels';
import {
  VIDEO_SURFACE_AUXILIARY_STATE,
  VIDEO_SURFACE_COMMIT_KICK,
  VIDEO_SURFACE_HOST_HIDDEN,
  VIDEO_SURFACE_PROBE_RESTORE,
  VIDEO_SURFACE_QUERY_STATE,
} from '../providers/video-surface-channels';

const MUSIC_ORIGIN = 'https://music.youtube.com';
// Better Lyrics has a fixed manifest key; shaders has a path-derived ID and is
// supplied by the main process after checking the loaded extension's path.
const BETTER_LYRICS_ID = 'effdbpeggelllpfkjppbokhmmiinhlmg';

export type WindowOpenDecision =
  | 'allow-pip'
  | 'allow-internal'
  | 'external'
  | 'deny';

const isMusicUrl = (url: URL | null) =>
  url?.protocol === 'https:' &&
  url.origin === MUSIC_ORIGIN &&
  !url.username &&
  !url.password;

export function isAllowedMainNavigation(
  url: string,
  ownExtensionIds: ReadonlySet<string> = new Set(),
): boolean {
  const parsed = URL.parse(url);
  if (parsed?.protocol === 'chrome-extension:') {
    return (
      !parsed.username &&
      !parsed.password &&
      !parsed.port &&
      (parsed.hostname === BETTER_LYRICS_ID ||
        ownExtensionIds.has(parsed.hostname))
    );
  }
  return (
    parsed?.protocol === 'https:' &&
    ['youtube.com', 'google.com'].some(
      (host) =>
        parsed.hostname === host || parsed.hostname.endsWith(`.${host}`),
    )
  );
}

export function classifyWindowOpen(
  url: string,
  frameName: string,
  ownExtensionIds: ReadonlySet<string> = new Set(),
): WindowOpenDecision {
  if (url === 'about:blank' && frameName === 'blyrics-pip') {
    return 'allow-pip';
  }
  if (isAllowedMainNavigation(url, ownExtensionIds)) {
    return 'allow-internal';
  }
  const protocol = URL.parse(url)?.protocol;
  return protocol === 'http:' || protocol === 'https:' ? 'external' : 'deny';
}

export function isTrustedIpcSenderUrl(
  url: string | undefined,
  localDocument?: string,
): boolean {
  if (!url) return false;
  const parsed = URL.parse(url);
  if (localDocument !== undefined) {
    const expected = URL.parse(localDocument);
    if (
      !expected ||
      (parsed?.protocol !== 'file:' && parsed?.protocol !== 'chrome-extension:')
    ) {
      return false;
    }
    parsed.hash = '';
    expected.hash = '';
    return parsed.href === expected.href;
  }
  return isMusicUrl(parsed);
}

const SEND_CHANNELS = new Set<string>([
  LOCAL_PLAYBACK,
  LOCAL_WANTED,
  // renderer.ts
  'peard:get-queue-response',
  'peard:get-shuffle-response',
  'peard:player-api-loaded',
  'peard:search-results',
  'peard:set-fullscreen',
  // providers/song-info-front.ts
  'peard:autoplay-changed',
  'peard:fullscreen-changed',
  'peard:fullscreen-changed-supported',
  'peard:like-changed',
  'peard:play-or-paused',
  'peard:repeat-changed',
  'peard:seeked',
  'peard:shuffle-changed',
  'peard:shuffle-changed-supported',
  'peard:time-changed',
  'peard:video-src-changed',
  'peard:volume-changed',
  // fullscreen-lyrics-window/controls.ts and providers/fullscreen-lyrics-notice.ts
  FULLSCREEN_WINDOW_OPEN,
  FULLSCREEN_WINDOW_NOTICE_STATE_REQUEST,
]);

const INVOKE_CHANNELS = new Set<string>([
  LOCAL_CHOOSE,
  LOCAL_REMOVE,
  LOCAL_SCAN,
  LOCAL_PAGE,
  LOCAL_STATE,
  LOCAL_LISTS,
  // loader/renderer.ts
  'peard:get-config',
  'peard:set-config',
  // providers/video-surface-keeper-front.ts
  VIDEO_SURFACE_COMMIT_KICK,
  VIDEO_SURFACE_QUERY_STATE,
  // Plugins using the renderer IPC context
  'audio-data', // crossfade/handoff.ts
  'audio-url', // crossfade/index.ts
  'music-together:prompt', // music-together/index.ts
  'peard:captions-selector', // captions-selector/renderer.tsx
  'peard:i18n-resource', // virtual:i18n stub of the renderer bundle
  'peard:quality-changer', // quality-changer/index.tsx
  // in-app-menu/renderer/{TitleBar,PanelItem}.tsx
  'get-menu',
  'get-menu-by-id',
  'peard:menu-event',
  'window-close',
  'window-is-maximized',
  'window-maximize',
  'window-minimize',
  'window-unmaximize',
]);

const RECEIVE_CHANNELS = new Set<string>([
  LOCAL_CHANGED,
  // renderer.ts
  'config-changed',
  'log',
  'peard:add-to-queue',
  'peard:clear-queue',
  'peard:click-fullscreen-button',
  'peard:custom-fonts-changed',
  'peard:get-fullscreen',
  'peard:get-queue',
  'peard:get-shuffle',
  'peard:move-in-queue',
  'peard:next-video',
  'peard:pause',
  'peard:play',
  'peard:previous-video',
  'peard:remove-from-queue',
  'peard:search',
  'peard:seek-by',
  'peard:seek-to',
  'peard:set-queue-index',
  'peard:shuffle',
  'peard:switch-repeat',
  'peard:toggle-mute',
  'peard:toggle-play',
  'peard:update-like',
  'peard:update-volume',
  'plugin:enable',
  'plugin:unload',
  // providers/song-info-front.ts
  'peard:setup-autoplay-changed-listener',
  'peard:setup-fullscreen-changed-listener',
  'peard:setup-like-changed-listener',
  'peard:setup-repeat-changed-listener',
  'peard:setup-seeked-listener',
  'peard:setup-shuffle-changed-listener',
  'peard:setup-time-changed-listener',
  'peard:setup-volume-changed-listener',
  'peard:update-song-info',
  // providers/fullscreen-lyrics-notice.ts and providers/video-surface-keeper-front.ts
  FULLSCREEN_WINDOW_NOTICE_STATE,
  VIDEO_SURFACE_AUXILIARY_STATE,
  VIDEO_SURFACE_HOST_HIDDEN,
  VIDEO_SURFACE_PROBE_RESTORE,
  // Plugins using the renderer IPC context
  'changeVolume', // precise-volume/renderer.ts
  'setVolume', // precise-volume/renderer.ts
  'equalizer:toggle-panel', // equalizer/renderer.tsx
  'pitch-shift:nudge', // pitch-shift/renderer.tsx
  'pitch-shift:set', // pitch-shift/renderer.tsx
  'sponsorblock-skip', // sponsorblock/index.ts
  'transparent-player:fullscreen-state', // transparent-player/renderer.tsx
  'transparent-player:toggle-panel', // transparent-player/renderer.tsx
  // in-app-menu/renderer/TitleBar.tsx
  'close-all-in-app-menu-panel',
  'refresh-in-app-menu',
  'toggle-in-app-menu',
  'window-maximize',
  'window-unmaximize',
]);

const CHANNELS_BY_OPERATION = {
  send: SEND_CHANNELS,
  invoke: INVOKE_CHANNELS,
  receive: RECEIVE_CHANNELS,
};

const RENDERER_CHANNELS = new Set([
  ...SEND_CHANNELS,
  ...INVOKE_CHANNELS,
  ...RECEIVE_CHANNELS,
]);

export function isAllowedRendererChannel(
  channel: string,
  operation?: keyof typeof CHANNELS_BY_OPERATION,
): boolean {
  return (operation ? CHANNELS_BY_OPERATION[operation] : RENDERER_CHANNELS).has(
    channel,
  );
}

const ALLOWED_PERMISSIONS = new Set([
  'fullscreen',
  'clipboard-sanitized-write',
  'speaker-selection',
  'mediaKeySystem',
]);

export function decidePermission(
  permission: string,
  requestingUrl: string,
): boolean {
  return (
    ALLOWED_PERMISSIONS.has(permission) && isMusicUrl(URL.parse(requestingUrl))
  );
}

export function isAllowedMprisUri(uri: string): boolean {
  return isMusicUrl(URL.parse(uri));
}

export function generateApiSecret(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
}

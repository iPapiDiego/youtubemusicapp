import type { LocalTrack } from './types';

type Handlers = Partial<
  Record<MediaSessionAction, MediaSessionActionHandler | null>
>;

/**
 * YouTube Music y la música local comparten `navigator.mediaSession`. Se guarda
 * lo que pone YouTube y, mientras manda lo local, no llega al sistema.
 */
export const createMediaSessionGuard = (session: MediaSession) => {
  const proto = Object.getPrototypeOf(session) as MediaSession;
  const metadata = Object.getOwnPropertyDescriptor(proto, 'metadata')!;
  const setHandler = session.setActionHandler.bind(session);
  const youtube: Handlers = {};
  let youtubeMetadata = metadata.get!.call(session) as MediaMetadata | null;
  // Con metadata ya puesta, el plugin se activó en caliente: YouTube registró
  // sus controles antes y no se pueden leer.
  const late = youtubeMetadata !== null;
  let local = false;
  let localActions: MediaSessionAction[] = [];

  session.setActionHandler = (action, handler) => {
    youtube[action] = handler;
    if (!local) setHandler(action, handler);
  };
  Object.defineProperty(session, 'metadata', {
    configurable: true,
    get: () => youtubeMetadata,
    set: (value: MediaMetadata | null) => {
      youtubeMetadata = value;
      if (!local) metadata.set!.call(session, value);
    },
  });

  const apply = (
    action: MediaSessionAction,
    handler: MediaSessionActionHandler | null,
  ) => {
    try {
      setHandler(action, handler);
    } catch {
      /* acción no admitida */
    }
  };

  return {
    claim(handlers: Handlers) {
      local = true;
      localActions = Object.keys(handlers) as MediaSessionAction[];
      for (const action of Object.keys(youtube) as MediaSessionAction[])
        apply(action, null);
      for (const action of localActions) apply(action, handlers[action]!);
    },
    show(track: LocalTrack) {
      if (!local) return;
      metadata.set!.call(
        session,
        new MediaMetadata({
          title: track.title,
          artist: track.artist,
          album: track.album,
        }),
      );
    },
    /** `fallback`: controles de YouTube si nunca se llegaron a ver. */
    release(fallback: Handlers = {}) {
      if (!local) return;
      local = false;
      for (const action of localActions)
        if (!(action in youtube))
          apply(action, (late && fallback[action]) || null);
      for (const action of Object.keys(youtube) as MediaSessionAction[])
        apply(action, youtube[action] ?? null);
      metadata.set!.call(session, youtubeMetadata);
    },
  };
};

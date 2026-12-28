/** Let the incoming copy finish its fade and absorb YouTube's reload. */
export function readyForAlignment(
  copyAgeSeconds: number,
  fadeInMs: number,
  secondsSinceReload: number | null,
) {
  return (
    copyAgeSeconds >= Math.max(3.5, fadeInMs / 1000) &&
    (secondsSinceReload === null || secondsSinceReload >= 0.5)
  );
}

/** Protect one late reload without overriding a user seek or a new track. */
export function watchLateReload(
  video: HTMLVideoElement,
  trackId: string,
  getTrackId: () => string | null,
  now: () => number = () => performance.now(),
  initialSeekTarget: number | null = null,
) {
  let position = video.currentTime;
  let sampledAt = now();
  let wasPaused = video.paused;
  let pending = false;
  let externalSeek = false;
  let reloadTarget = initialSeekTarget;
  let done = false;
  let fallback: ReturnType<typeof setTimeout> | undefined;
  const cleanup = () => {
    if (done) return;
    done = true;
    clearTimeout(expiry);
    if (fallback) clearTimeout(fallback);
    video.removeEventListener('timeupdate', sample);
    video.removeEventListener('emptied', emptied);
    video.removeEventListener('loadedmetadata', loaded);
    video.removeEventListener('seeking', seeking);
    video.removeEventListener('seeked', restore);
  };
  const sample = () => {
    if (getTrackId() !== trackId) return cleanup();
    if (!pending && !video.seeking && Number.isFinite(video.currentTime)) {
      position = video.currentTime;
      sampledAt = now();
      wasPaused = video.paused;
    }
  };
  const emptied = () => {
    if (getTrackId() !== trackId) return cleanup();
    pending = true;
  };
  const restore = () => {
    if (done) return;
    if (!pending) {
      if (externalSeek) {
        externalSeek = false;
        position = video.currentTime;
        reloadTarget = video.currentTime;
        sampledAt = now();
        wasPaused = video.paused;
      }
      return;
    }
    if (getTrackId() !== trackId) return cleanup();
    const expected =
      position + (wasPaused ? 0 : Math.max(0, now() - sampledAt) / 1000);
    const returnedToOldSeek =
      reloadTarget !== null && Math.abs(video.currentTime - reloadTarget) <= 0.35;
    cleanup();
    if (returnedToOldSeek && Number.isFinite(expected) && video.currentTime < expected - 0.25) {
      video.currentTime = expected;
    }
  };
  const loaded = () => {
    if (pending && !fallback) {
      fallback = setTimeout(() => {
        fallback = undefined;
        if (
          !video.seeking &&
          reloadTarget !== null &&
          Math.abs(video.currentTime - reloadTarget) <= 0.35
        ) restore();
      }, 250);
    }
  };
  const seeking = () => {
    if (!pending) externalSeek = true;
  };
  const expiry = setTimeout(cleanup, 15_000);
  video.addEventListener('timeupdate', sample);
  video.addEventListener('emptied', emptied);
  video.addEventListener('loadedmetadata', loaded);
  video.addEventListener('seeking', seeking);
  video.addEventListener('seeked', restore);
  return cleanup;
}

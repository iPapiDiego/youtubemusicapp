export const LYRICS_API_ORIGIN = 'https://lyrics.api.dacubeking.com';
export const PRECONNECT_MIN_INTERVAL_MS = 30_000;

/**
 * Pure decision for preconnecting to the lyrics API: only when the main
 * window is visible, the lyrics extension is loaded, and at least 30 seconds
 * have passed since the last preconnect.
 */
export const shouldPreconnect = (
  now: number,
  last: number | null,
  hidden: boolean,
  extensionLoaded: boolean,
): boolean => {
  if (hidden || !extensionLoaded) return false;
  if (last === null) return true;
  return now - last >= PRECONNECT_MIN_INTERVAL_MS;
};

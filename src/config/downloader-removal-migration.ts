/**
 * The downloader plugin was removed: drops its saved settings from existing
 * profiles so that it is not reported as an orphan plugin. Downloaded files are
 * never touched. Once the key is gone there is nothing left to do, so no marker
 * is needed, and it does not depend on the app version (see
 * no-video-migration.ts).
 */

export interface DownloaderRemovalStore {
  get(key: string): unknown;
  delete(key: string): void;
}

const PLUGIN_KEY = 'plugins.downloader';

export function applyDownloaderRemovalMigration(
  store: DownloaderRemovalStore,
): boolean {
  // Legacy array format is handled by the 1.7.0 migration; nothing to do here.
  if (Array.isArray(store.get('plugins'))) return false;
  if (store.get(PLUGIN_KEY) === undefined) return false;

  store.delete(PLUGIN_KEY);
  return true;
}

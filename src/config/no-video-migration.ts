/**
 * One-time migration: turns on the "no video clip" mode of video-toggle for
 * profiles that already exist. A marker is stored so that the user can turn the
 * mode off afterwards (plugin menu) and it is never forced on again.
 *
 * It does not depend on the app version because `conf` only runs range
 * migrations when a profile enters the range, which skips profiles already
 * at the current version.
 */

export interface NoVideoMigrationStore {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
}

const PLUGIN_KEY = 'plugins.video-toggle';

export function applyNoVideoMigration(store: NoVideoMigrationStore): boolean {
  const plugins = store.get('plugins');
  // Legacy array format is handled by the 1.7.0 migration; nothing to do here.
  if (Array.isArray(plugins)) return false;

  const current = store.get(PLUGIN_KEY);
  const config =
    current && typeof current === 'object' && !Array.isArray(current)
      ? (current as Record<string, unknown>)
      : {};
  if (config.noVideoMigrated === true) return false;

  store.set(PLUGIN_KEY, {
    ...config,
    enabled: true,
    mode: 'custom',
    forceHide: false,
    hideVideo: true,
    noVideo: true,
    noVideoMigrated: true,
  });
  return true;
}

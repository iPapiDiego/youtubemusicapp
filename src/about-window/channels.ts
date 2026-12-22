// preload.cjs repite estos nombres: es CommonJS autocontenido (sandbox).
export const ABOUT_INVOKE_CHANNELS = {
  getState: 'updater:get-state',
  check: 'updater:check',
  download: 'updater:download',
  install: 'updater:install',
  retry: 'updater:retry',
  setAutoInstall: 'updater:set-auto-install',
} as const;

export const ABOUT_STATE_EVENT = 'updater:state';

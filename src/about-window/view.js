// Se inyecta tal cual en about.html (sin import/export) y las pruebas lo evalúan.
// Traduce el estado del actualizador a lo que muestra la fila de About.
/** @param {import('../updater/types').UpdateState} state */
// oxlint-disable-next-line eslint/no-unused-vars -- la usa about.html
function aboutView(state) {
  /** @type {{ labelKey: string, action: string | null, progress: number | null, errorKey: string | null, showToggle: boolean }} */
  const view = {
    labelKey: 'check',
    action: 'check',
    progress: null,
    errorKey: null,
    showToggle: !state.manualOnly,
  };
  const set = (
    /** @type {string} */ labelKey,
    /** @type {string | null} */ action,
  ) => {
    view.labelKey = labelKey;
    view.action = action;
  };

  switch (state.status) {
    case 'checking':
    case 'installing':
      set(state.status, null);
      break;
    case 'up-to-date':
      set('up-to-date', 'check');
      break;
    case 'available':
      // Con manualOnly, download() abre la página de la release.
      set(state.manualOnly ? 'open-release' : 'update-to', 'download');
      break;
    case 'downloading':
      set('downloading', null);
      view.progress = state.percent || 0;
      break;
    case 'ready':
      set('restart', 'install');
      break;
    case 'error':
      set('retry', 'retry');
      view.errorKey = 'error-' + (state.errorCode || 'unknown');
      break;
  }

  return view;
}

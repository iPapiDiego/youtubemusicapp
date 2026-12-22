'use strict';

// oxlint-disable-next-line typescript/no-require-imports
const { contextBridge, ipcRenderer } = require('electron');

// Autocontenido (solo require('electron')) para sandbox: true.
// Los nombres de canal coinciden con ./channels.ts.
contextBridge.exposeInMainWorld('glassyUpdater', {
  getState: () => ipcRenderer.invoke('updater:get-state'),
  check: () => ipcRenderer.invoke('updater:check'),
  download: () => ipcRenderer.invoke('updater:download'),
  install: () => ipcRenderer.invoke('updater:install'),
  retry: () => ipcRenderer.invoke('updater:retry'),
  setAutoInstall: (value) =>
    ipcRenderer.invoke('updater:set-auto-install', value === true),
  onState: (callback) => {
    /** @param {unknown} _event @param {unknown} state */
    const listener = (_event, state) => {
      /** @type {(value: unknown) => void} */ (callback)(state);
    };
    ipcRenderer.on('updater:state', listener);
    return () => {
      ipcRenderer.removeListener('updater:state', listener);
    };
  },
});

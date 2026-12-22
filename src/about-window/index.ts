import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { app, BrowserWindow, shell } from 'electron';
import i18next from 'i18next';

import aboutHtmlRaw from '@/about.html?raw';
import {
  getChangelog,
  refreshChangelog,
  serializeForScript,
  type ChangelogPayload,
} from '@/changelog';
import { t } from '@/i18n';
import { ipcMain, trustLocalDocumentIpc } from '@/security/main-ipc';
import { updater } from '@/updater';

import { ABOUT_INVOKE_CHANNELS, ABOUT_STATE_EVENT } from './channels';
import { registerAboutIpc, shouldCheckOnOpen } from './ipc';
import aboutViewSource from './view.js?raw';

import packageJson from '../../package.json';

const TEXT_KEYS = [
  'check',
  'checking',
  'up-to-date',
  'update-to',
  'downloading',
  'restart',
  'installing',
  'retry',
  'open-release',
  'auto-update',
  'error-network',
  'error-checksum',
  'error-install',
  'error-unknown',
] as const;

// Los huecos {{version}} y {{percent}} los rellena la página.
const aboutTexts = () =>
  Object.fromEntries(
    TEXT_KEYS.map((key) => [
      key,
      t(`main.about.${key}`, {
        version: '{{version}}',
        percent: '{{percent}}',
        interpolation: { escapeValue: false },
      }),
    ]),
  );

let aboutWindow: BrowserWindow | null = null;
let ipcRegistered = false;

const openExternal = (url: string) => {
  const protocol = URL.parse(url)?.protocol;
  if (protocol !== 'https:' && protocol !== 'http:') return;
  shell.openExternal(url).catch(() => {
    console.warn('[About] Could not open external URL');
  });
};

export const openAboutWindow = (parentWin?: BrowserWindow) => {
  if (aboutWindow && !aboutWindow.isDestroyed()) {
    aboutWindow.focus();
    return;
  }

  if (!ipcRegistered) {
    ipcRegistered = true;
    registerAboutIpc(ipcMain, updater);
  }

  const win = new BrowserWindow({
    parent: parentWin,
    // modal removed — prevents parent window flash on close
    width: 600,
    height: 700,
    resizable: false,
    title: 'About YouTube Music',
    minimizable: false,
    maximizable: false,
    autoHideMenuBar: true,
    frame: false,
    transparent: true,
    show: false,
    backgroundColor: '#00000000',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      preload: path.join(__dirname, '..', 'preload', 'about-preload.cjs'),
    },
  });
  aboutWindow = win;

  win.once('ready-to-show', () => {
    win.show();
  });

  // La página no navega: los enlaces se abren en el navegador del sistema.
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event) => {
    event.preventDefault();
    openExternal(event.url);
  });

  if (shouldCheckOnOpen(updater.getState().status)) {
    updater.check().catch(() => {});
  }

  // Documento local en un directorio nuevo por apertura: el IPC solo confía
  // en file:, nunca en data:.
  const directory = mkdtempSync(
    path.join(app.getPath('temp'), 'glassy-about-'),
  );
  const file = path.join(directory, 'about.html');
  const fileUrl = pathToFileURL(file).href;
  const initialChangelog = getChangelog();
  const language = /^[\w-]+$/.test(i18next.language) ? i18next.language : 'en';
  writeFileSync(
    file,
    aboutHtmlRaw
      .replace('__ABOUT_LANG__', () => language)
      .replace('${packageJson.version}', () => packageJson.version)
      .replace('/*__CHANGELOG_DATA__*/null', () =>
        serializeForScript(initialChangelog),
      )
      .replace('/*__ABOUT_VIEW__*/', () => aboutViewSource)
      .replace('/*__ABOUT_UPDATE__*/null', () =>
        serializeForScript({
          state: updater.getState(),
          texts: aboutTexts(),
        }),
      ),
    'utf8',
  );

  trustLocalDocumentIpc(
    win.webContents,
    fileUrl,
    Object.values(ABOUT_INVOKE_CHANNELS),
  );
  const unsubscribe = updater.subscribe((state) => {
    if (!win.isDestroyed()) win.webContents.send(ABOUT_STATE_EVENT, state);
  });

  win.loadURL(fileUrl).catch((error: unknown) => {
    console.warn('[About] Could not load the About window', error);
  });

  const applyChangelog = (payload: ChangelogPayload) => {
    if (win.isDestroyed()) return;

    win.webContents
      .executeJavaScript(
        `window.__glassySetChangelog(${serializeForScript(payload)})`,
      )
      .catch((error: unknown) => {
        console.warn('[changelog] Could not update the About window', error);
      });
  };

  // The renderer defines __glassySetChangelog at the end of the page, so if
  // the request wins the race against the page finishing load, queue it.
  let pendingChangelog: ChangelogPayload | null = null;
  win.webContents.once('did-finish-load', () => {
    if (!pendingChangelog) return;
    applyChangelog(pendingChangelog);
    pendingChangelog = null;
  });

  // Mở ngay bằng dữ liệu đã lưu, rồi cập nhật ngầm từ GitHub.
  // Force: mở About là hành động chủ động, luôn muốn dữ liệu mới nhất
  // (ETag vẫn trả 304 khi không đổi nên chi phí rất nhỏ).
  refreshChangelog(true)
    .then((latest) => {
      if (!latest || win.isDestroyed()) return;
      if (JSON.stringify(latest) === JSON.stringify(initialChangelog)) return;

      if (win.webContents.isLoading()) {
        pendingChangelog = latest;
      } else {
        applyChangelog(latest);
      }
    })
    .catch((error: unknown) => {
      console.warn('[changelog] Could not refresh the About window', error);
    });

  // Handle close animation at the Electron level (compositor, not renderer)
  win.webContents.on('page-title-updated', (event, title) => {
    event.preventDefault();
    if (title !== '__GLASSY_CLOSE__') return;
    if (win.isDestroyed()) return;

    // Delay opacity fade by 120ms so CSS scale/blur is visible first
    setTimeout(() => {
      if (win.isDestroyed()) return;
      let opacity = 1;
      const steps = 18;
      const interval = 280 / steps; // faster fade since we delayed
      const fadeTimer = setInterval(() => {
        opacity -= 1 / steps;
        if (opacity <= 0) {
          clearInterval(fadeTimer);
          if (!win.isDestroyed()) win.destroy();
        } else if (!win.isDestroyed()) {
          win.setOpacity(Math.max(0, opacity));
        } else {
          clearInterval(fadeTimer);
        }
      }, interval);
    }, 120);
  });

  win.on('closed', () => {
    unsubscribe();
    if (aboutWindow === win) aboutWindow = null;
    try {
      rmSync(directory, { recursive: true, force: true });
    } catch (error) {
      console.warn('[About] Could not remove the temporary page', error);
    }
  });
};

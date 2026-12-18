import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

import { test, expect, _electron as electron } from '@playwright/test';

const appPath = path.resolve(import.meta.dirname, '..');
const musicUrl = 'https://music.youtube.com';
const consentUrl = 'https://consent.youtube.com';

// DevTools only open on their own when GLASSY_OPEN_DEVTOOLS=1 is set; every
// other launch (including NODE_ENV=test) must leave them closed.
for (const [nodeEnv, openDevTools] of [
  ['test', false],
  ['production', false],
  ['test', true],
]) {
  const label = openDevTools ? `${nodeEnv}, GLASSY_OPEN_DEVTOOLS=1` : nodeEnv;
  test(`App launches with scriptable Picture-in-Picture (${label})`, async () => {
    const userDataDir = await fs.mkdtemp(
      path.join(os.tmpdir(), `glassy-music-test-${nodeEnv}-`),
    );
    const env = { ...process.env, NODE_ENV: nodeEnv };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.GLASSY_OPEN_DEVTOOLS;
    if (openDevTools) env.GLASSY_OPEN_DEVTOOLS = '1';

    try {
      // Isolate userData per launch so a Service Worker persisted by an earlier
      // run cannot deadlock Playwright's initial CDP attach, and parallel
      // workers do not collide on requestSingleInstanceLock().
      const app = await electron.launch({
        cwd: appPath,
        env,
        args: [
          appPath,
          `--user-data-dir=${userDataDir}`,
          '--no-sandbox',
          '--disable-gpu',
          '--whitelisted-ips=',
          '--disable-dev-shm-usage',
        ],
      });

      try {
        await expect
          .poll(
            () =>
              app
                .windows()
                .some(
                  (page) =>
                    page.url().startsWith(musicUrl) ||
                    page.url().startsWith(consentUrl),
                ),
            { timeout: 20_000 },
          )
          .toBe(true);
        const window = app
          .windows()
          .find(
            (page) =>
              page.url().startsWith(musicUrl) ||
              page.url().startsWith(consentUrl),
          );

        const consentForm = await window.$(
          "form[action='https://consent.youtube.com/save']",
        );
        if (consentForm) {
          await consentForm.click('button');
          await expect
            .poll(() => window.url().startsWith(musicUrl), { timeout: 15_000 })
            .toBe(true);
        }

        expect(window.url().startsWith(musicUrl)).toBe(true);

        const browserWindow = await app.browserWindow(window);
        const pipState = await browserWindow.evaluate((win) =>
          win.webContents.executeJavaScript(
            `(() => {
              const pip = window.open(
                'about:blank',
                'blyrics-pip',
                'popup=yes,width=720,height=300',
              );
              if (!pip) return null;

              try {
                pip.document.body.textContent = 'Floating lyrics';
                return {
                  hasOpener: pip.opener === globalThis,
                  text: pip.document.body.textContent,
                  reusesWindow: window.open('', 'blyrics-pip') === pip,
                  nodeIntegration: typeof pip.require,
                };
              } finally {
                pip.close();
              }
            })()`,
            true,
          ),
        );

        expect(pipState).toEqual({
          hasOpener: true,
          text: 'Floating lyrics',
          reusesWindow: true,
          nodeIntegration: 'undefined',
        });

        // The app's own did-finish-load listener was registered first, so by
        // the time this one runs it has already decided whether to open them.
        await browserWindow.evaluate(
          (win) =>
            new Promise((resolve) => {
              if (win.webContents.isLoading()) {
                win.webContents.once('did-finish-load', () => resolve());
              } else {
                resolve();
              }
            }),
        );
        await expect
          .poll(() =>
            browserWindow.evaluate((win) => win.webContents.isDevToolsOpened()),
          )
          .toBe(openDevTools);
      } finally {
        await app.close();
      }
    } finally {
      await fs
        .rm(userDataDir, {
          recursive: true,
          force: true,
          maxRetries: 5,
          retryDelay: 100,
        })
        .catch(() => {});
    }
  });
}

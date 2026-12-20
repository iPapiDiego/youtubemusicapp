import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

import { expect, test } from '@playwright/test';

test.use({ launchOptions: { chromiumSandbox: true } });

const source = (path) => {
  const text = readFileSync(path, 'utf8').replace(
    /import\s+[\s\S]*?\s+from\s+['"][^'"]+['"];\s*/g,
    '',
  );
  return stripTypeScriptTypes(text).replace(/^export /gm, '');
};

test('hidden animation pause excludes dialog overlays and their descendants', async ({
  page,
}) => {
  await page.setContent('<main><span id="normal">normal</span></main>');
  await page.addStyleTag({
    content: readFileSync('src/music-player.css', 'utf8'),
  });
  await page.addStyleTag({
    content:
      '@keyframes entrance { from { opacity: 0 } to { opacity: 1 } } * { animation: entrance 0.1s forwards } *::before { content: ""; animation: entrance 0.1s forwards }',
  });
  await page.evaluate(() => {
    document.documentElement.setAttribute('data-host-hidden', '');
    for (const tag of [
      'tp-yt-paper-dialog',
      'tp-yt-iron-overlay-backdrop',
      'ytmusic-popup-container',
      'yt-confirm-dialog-renderer',
      'ytmusic-you-there-renderer',
      'tp-yt-iron-dropdown',
    ]) {
      const element = document.createElement(tag);
      element.innerHTML = '<span>contenido</span>';
      document.body.append(element);
    }
  });
  await expect
    .poll(() =>
      page
        .locator('tp-yt-paper-dialog')
        .evaluate((el) => getComputedStyle(el).opacity),
    )
    .toBe('1');
  const states = await page.evaluate(() =>
    [...document.body.children]
      .filter((el) => el.tagName !== 'MAIN')
      .map((el) => [
        getComputedStyle(el).animationPlayState,
        getComputedStyle(el.firstElementChild).animationPlayState,
        getComputedStyle(el.firstElementChild, '::before').animationPlayState,
      ]),
  );
  expect(states).toEqual(Array(6).fill(['running', 'running', 'running']));
  await expect(page.locator('#normal')).toHaveCSS(
    'animation-play-state',
    'paused',
  );
});

test('trusted interaction and visible events recover stale host state without trusting synthetic input', async ({
  page,
}) => {
  await page.setContent('<button>Acción</button>');
  await page.evaluate(() => {
    window.testState = { hostHidden: false, hasAuxiliaryWindow: false };
    window.calls = 0;
    window.listeners = {};
    window.ipcRenderer = {
      on(channel, callback) {
        window.listeners[channel] = callback;
      },
      invoke() {
        window.calls++;
        return Promise.resolve({ ...window.testState });
      },
    };
  });
  const code = [
    'src/providers/host-visibility.ts',
    'src/providers/video-surface-channels.ts',
    'src/providers/video-surface-keeper-front.ts',
  ]
    .map(source)
    .join('\n');
  await page.addScriptTag({ content: `${code}\nsetupVideoSurfaceKeeper();` });
  await page.evaluate(() =>
    window.listeners['video-surface:host-hidden']({}, true),
  );
  await expect(page.locator('html')).toHaveAttribute('data-host-hidden', '');
  const initialCalls = await page.evaluate(() => window.calls);
  await page.evaluate(() =>
    window.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })),
  );
  expect(await page.evaluate(() => window.calls)).toBe(initialCalls);
  await page.getByRole('button').click();
  await expect(page.locator('html')).not.toHaveAttribute(
    'data-host-hidden',
    '',
  );
  await page.evaluate(() => {
    window.testState.hostHidden = true;
    window.listeners['video-surface:host-hidden']({}, true);
  });
  await page.getByRole('button').click();
  await expect(page.locator('html')).toHaveAttribute('data-host-hidden', '');
  await page.evaluate(() => {
    window.testState.hostHidden = false;
    window.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.locator('html')).not.toHaveAttribute(
    'data-host-hidden',
    '',
  );
  await page.evaluate(() => {
    window.ipcRenderer.invoke = () =>
      new Promise((resolve) => {
        window.resolveQuery = resolve;
      });
    window.dispatchEvent(new Event('visibilitychange'));
    window.listeners['video-surface:host-hidden']({}, true);
    window.resolveQuery({ hostHidden: false, hasAuxiliaryWindow: false });
  });
  await expect(page.locator('html')).toHaveAttribute('data-host-hidden', '');
});

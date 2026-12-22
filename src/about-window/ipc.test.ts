import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';

import { ABOUT_INVOKE_CHANNELS, ABOUT_STATE_EVENT } from './channels';
import { registerAboutIpc } from './ipc';

import {
  isAllowedRendererChannel,
  isTrustedIpcSenderUrl,
} from '../security/policy';

type Handler = (event: unknown, ...args: unknown[]) => unknown;

const setup = () => {
  const handlers = new Map<string, Handler>();
  const calls: unknown[][] = [];
  const record =
    (name: string) =>
    (...args: unknown[]) => {
      calls.push([name, ...args]);
      return Promise.resolve();
    };
  registerAboutIpc(
    { handle: (channel, listener) => handlers.set(channel, listener) },
    {
      getState: () => ({
        status: 'idle',
        currentVersion: '1.0.0',
        autoInstall: false,
        manualOnly: false,
      }),
      check: record('check'),
      download: record('download'),
      install: record('install'),
      retry: record('retry'),
      setAutoInstall: (value) => {
        calls.push(['setAutoInstall', value]);
      },
    },
  );
  return { handlers, calls };
};

test('set-auto-install solo acepta un booleano estricto', () => {
  const { handlers, calls } = setup();
  const handler = handlers.get(ABOUT_INVOKE_CHANNELS.setAutoInstall)!;
  for (const value of [undefined, null, 0, 1, 'true', {}, [true]]) {
    handler({}, value);
  }
  expect(calls).toEqual([]);
  handler({}, true);
  handler({}, false);
  expect(calls).toEqual([
    ['setAutoInstall', true],
    ['setAutoInstall', false],
  ]);
});

test('las acciones ignoran los argumentos del renderer', async () => {
  const { handlers, calls } = setup();
  for (const name of ['check', 'download', 'install', 'retry'] as const) {
    await handlers.get(ABOUT_INVOKE_CHANNELS[name])!(
      {},
      'https://evil.example',
      '/tmp/x',
    );
  }
  expect(calls).toEqual([['check'], ['download'], ['install'], ['retry']]);
});

test('solo el documento local de About es de confianza para sus canales', () => {
  const about = 'file:///tmp/glassy-about-a/about.html';
  expect(isTrustedIpcSenderUrl(about, about)).toBe(true);
  for (const other of [
    'file:///tmp/glassy-about-b/about.html',
    'data:text/html,about',
    'https://music.youtube.com/',
  ]) {
    expect(isTrustedIpcSenderUrl(other, about), other).toBe(false);
  }
  // Y el renderer de YouTube Music no tiene ninguno de estos canales.
  for (const channel of [
    ...Object.values(ABOUT_INVOKE_CHANNELS),
    ABOUT_STATE_EVENT,
  ]) {
    expect(isAllowedRendererChannel(channel), channel).toBe(false);
  }
});

test('el preload expone el contrato con los mismos canales', () => {
  const invoked: unknown[][] = [];
  const listeners = new Map<string, unknown>();
  let api: Record<string, (value?: unknown) => unknown> = {};
  const electron = {
    contextBridge: {
      exposeInMainWorld: (name: string, value: typeof api) => {
        expect(name).toBe('glassyUpdater');
        api = value;
      },
    },
    ipcRenderer: {
      invoke: (...args: unknown[]) => invoked.push(args),
      on: (channel: string, listener: unknown) =>
        listeners.set(channel, listener),
      removeListener: (channel: string) => listeners.delete(channel),
    },
  };
  // oxlint-disable typescript/no-implied-eval, typescript/no-unsafe-call
  new Function(
    'require',
    readFileSync(new URL('./preload.cjs', import.meta.url), 'utf8'),
  )(() => electron);

  for (const name of Object.keys(ABOUT_INVOKE_CHANNELS)) api[name]('x');
  expect(invoked.map(([channel]) => channel)).toEqual(
    Object.values(ABOUT_INVOKE_CHANNELS),
  );
  expect(invoked.at(-1)).toEqual([ABOUT_INVOKE_CHANNELS.setAutoInstall, false]);

  const off = api.onState(() => {}) as () => void;
  expect(listeners.has(ABOUT_STATE_EVENT)).toBe(true);
  off();
  expect(listeners.has(ABOUT_STATE_EVENT)).toBe(false);
});

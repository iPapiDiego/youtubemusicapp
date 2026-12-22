import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';

import { isUpdatePending, shouldCheckOnOpen } from './ipc';

import type { UpdateState, UpdateStatus } from '../updater/types';

const source = readFileSync(new URL('./view.js', import.meta.url), 'utf8');
// oxlint-disable typescript/no-implied-eval, typescript/no-unsafe-call
const aboutView = new Function(`${source}\nreturn aboutView;`)() as (
  state: UpdateState,
) => {
  labelKey: string;
  action: string | null;
  progress: number | null;
  errorKey: string | null;
  showToggle: boolean;
};

const state = (
  status: UpdateStatus,
  extra: Partial<UpdateState> = {},
): UpdateState => ({
  status,
  currentVersion: '1.0.0',
  autoInstall: false,
  manualOnly: false,
  ...extra,
});

test('cada estado tiene su botón y los pasos en curso no tienen acción', () => {
  const expected: [UpdateStatus, string, string | null][] = [
    ['idle', 'check', 'check'],
    ['checking', 'checking', null],
    ['up-to-date', 'up-to-date', 'check'],
    ['available', 'update-to', 'download'],
    ['downloading', 'downloading', null],
    ['ready', 'restart', 'install'],
    ['installing', 'installing', null],
    ['error', 'retry', 'retry'],
  ];
  for (const [status, labelKey, action] of expected) {
    expect(aboutView(state(status)), status).toMatchObject({
      labelKey,
      action,
      showToggle: true,
    });
  }
});

test('el progreso y el mensaje de error salen del estado', () => {
  expect(aboutView(state('downloading', { percent: 42 })).progress).toBe(42);
  expect(aboutView(state('error', { errorCode: 'checksum' })).errorKey).toBe(
    'error-checksum',
  );
  expect(aboutView(state('error')).errorKey).toBe('error-unknown');
});

test('manualOnly abre la release y oculta el interruptor', () => {
  expect(aboutView(state('available', { manualOnly: true }))).toMatchObject({
    labelKey: 'open-release',
    action: 'download',
    showToggle: false,
  });
});

test('menú y búsqueda al abrir según el estado', () => {
  for (const status of ['available', 'downloading', 'ready'] as const) {
    expect(isUpdatePending(status), status).toBe(true);
    expect(shouldCheckOnOpen(status), status).toBe(status === 'available');
  }
  for (const status of ['idle', 'up-to-date', 'error'] as const) {
    expect(isUpdatePending(status), status).toBe(false);
    expect(shouldCheckOnOpen(status), status).toBe(true);
  }
  expect(shouldCheckOnOpen('installing')).toBe(false);
});

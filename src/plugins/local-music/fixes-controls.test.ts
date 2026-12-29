import { expect, test } from '@playwright/test';

import { createLifecycle } from './lifecycle';
import { localKeyAction } from './shortcuts';

import { followLocalDisplay } from '../../providers/local-display';
import { parseLocalNowPlaying } from '../../providers/local-playback';
import { createMprisLocal } from '../shortcuts/mpris-local';

const fakeMpris = () => ({
  metadata: {} as Record<string, unknown>,
  playbackStatus: 'Stopped',
  loopStatus: 'Playlist',
  shuffle: true,
  canGoNext: false,
  canGoPrevious: false,
  position: -1,
  setLoopStatus(value: string) {
    this.loopStatus = value;
  },
  setPlaybackStatus(value: string) {
    this.playbackStatus = value;
  },
  setPosition(value: number) {
    this.position = value;
  },
});

const song = parseLocalNowPlaying({
  id: 'abcdefghijklmnop',
  title: 'Local',
  duration: 10,
  repeat: 'one',
  shuffle: false,
})!;

test('5 y 6: MPRIS refleja lo local y se limpia o vuelve a YouTube', () => {
  const player = fakeMpris();
  const mpris = createMprisLocal(player, (id) => id);
  mpris.apply(song);
  expect(player).toMatchObject({
    loopStatus: 'Track',
    shuffle: false,
    playbackStatus: 'Playing',
  });
  // Pedir «Playlist» desde «una» son dos pasos del ciclo local.
  expect(mpris.repeatSteps('Playlist')).toBe(2);
  // YouTube (en pausa) informa mientras manda lo local: no pisa lo mostrado.
  expect(mpris.youtubeLoop('None')).toBe(false);
  expect(mpris.youtubeShuffle(true)).toBe(false);
  let shown = 0;
  mpris.apply(null, () => {
    shown++;
    return false;
  });
  expect(shown).toBe(1);
  expect(player).toMatchObject({
    metadata: {},
    playbackStatus: 'Stopped',
    loopStatus: 'None',
    shuffle: true,
    canGoNext: false,
    position: 0,
  });
  expect(mpris.repeatSteps('Playlist')).toBeNull();
  expect(mpris.youtubeLoop('Track')).toBe(true);
});

test('6: bandeja y Touch Bar se limpian si nunca sonó YouTube', () => {
  const calls: string[] = [];
  let emit!: (value: ReturnType<typeof parseLocalNowPlaying>) => void;
  let youtube: { title: string } | null = null;
  followLocalDisplay({
    subscribe: (listener) => (emit = listener),
    youtube: () => youtube,
    showLocal: (value) => calls.push(value.title),
    showYoutube: (value) => calls.push(value.title),
    clear: () => calls.push('clear'),
  });
  emit(song);
  emit(song);
  emit(null);
  youtube = { title: 'YouTube' };
  emit(song);
  emit(null);
  expect(calls).toEqual(['Local', 'clear', 'Local', 'YouTube']);
});

test('7: teclas que no llegan a YouTube ni roban el elemento enfocado', () => {
  const on = (kind: 'button' | 'row' | 'other' | 'none') => () => kind;
  expect(localKeyAction('+', false, on('none'))).toBe('swallow');
  expect(localKeyAction('_', true, on('button'))).toBe('swallow');
  expect(localKeyAction(' ', false, on('none'))).toBe('toggle');
  expect(localKeyAction(' ', false, on('button'))).toBe('click');
  expect(localKeyAction('Enter', false, on('button'))).toBe('click');
  expect(localKeyAction(' ', false, on('row'))).toBe('swallow');
  expect(localKeyAction('Enter', false, on('row'))).toBeNull();
  expect(localKeyAction(' ', false, on('other'))).toBeNull();
  expect(localKeyAction('j', false, on('button'))).toBe('next');
  expect(localKeyAction('n', false, on('none'))).toBeNull();
  expect(localKeyAction('n', true, on('none'))).toBe('next');
});

test('9: desactivar y activar muy seguido no choca', async () => {
  let active = false;
  const log: string[] = [];
  const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
  const lifecycle = createLifecycle(
    async () => {
      if (active) throw new Error('Local music already active');
      active = true;
      await tick();
      log.push('start');
    },
    async () => {
      await tick();
      active = false;
      log.push('stop');
    },
  );
  await Promise.all([
    lifecycle.start(),
    lifecycle.stop(),
    lifecycle.start(),
    lifecycle.stop(),
    lifecycle.start(),
  ]);
  expect(log).toEqual(['start', 'stop', 'start', 'stop', 'start']);
});

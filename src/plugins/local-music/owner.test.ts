import { expect, test } from '@playwright/test';

import { load } from './test-fixtures';

import type { OwnerModule } from './types';

const setup = async (youtubePaused = false) => {
  const { createPlaybackOwner } = await load<OwnerModule>('owner');
  const calls: string[] = [];
  const state = { paused: youtubePaused };
  const note = (call: string) => {
    calls.push(call);
  };
  const controls = (name: string) => ({
    pause: () => note(`${name}.pause`),
    next: () => note(`${name}.next`),
    previous: () => note(`${name}.previous`),
    seekTo: (seconds: number) => note(`${name}.seekTo:${seconds}`),
  });
  const owner = createPlaybackOwner({
    youtube: {
      ...controls('youtube'),
      play: () => note('youtube.play'),
      isPaused: () => state.paused,
    },
    local: {
      ...controls('local'),
      play: (id) => note(`local.play:${id ?? ''}`),
    },
  });
  const youtube = (paused: boolean) => {
    state.paused = paused;
    owner.youtubeStateChanged(paused);
  };
  return { owner, calls, youtube };
};

const command = (owner: Awaited<ReturnType<typeof setup>>['owner']) => {
  owner.play();
  owner.pause();
  owner.next();
  owner.previous();
  owner.seekTo(30);
};

test.describe('quién suena', () => {
  test('C3: empieza mandando YouTube', async () => {
    const { owner, calls } = await setup();

    command(owner);

    expect(owner.current()).toBe('youtube');
    expect(calls).toEqual([
      'youtube.play',
      'youtube.pause',
      'youtube.next',
      'youtube.previous',
      'youtube.seekTo:30',
    ]);
  });

  test('local solo suena cuando YouTube ya está en pausa', async () => {
    const { owner, calls, youtube } = await setup();

    owner.playLocal('uno');
    expect(calls).toEqual(['youtube.pause']);

    youtube(true);
    expect(calls).toEqual(['youtube.pause', 'local.play:uno']);
    expect(owner.current()).toBe('local');
  });

  test('con YouTube en pausa suena sin pedir nada', async () => {
    const { owner, calls } = await setup(true);

    owner.playLocal('uno');

    expect(calls).toEqual(['local.play:uno']);
    expect(owner.current()).toBe('local');
  });

  test('mientras espera la pausa solo vale la última elegida', async () => {
    const { owner, calls, youtube } = await setup();

    owner.playLocal('uno');
    owner.playLocal('dos');
    youtube(true);
    youtube(true);

    expect(calls.filter((c) => c.startsWith('local.play'))).toEqual([
      'local.play:dos',
    ]);
  });

  test('pausar mientras espera cancela el arranque local', async () => {
    const { owner, calls, youtube } = await setup();

    owner.playLocal('uno');
    owner.pause();
    youtube(true);

    expect(calls.filter((c) => c.startsWith('local.play'))).toEqual([]);
  });

  test('C3: los controles van a lo local', async () => {
    const { owner, calls } = await setup(true);
    owner.playLocal('uno');
    calls.length = 0;

    command(owner);

    expect(calls).toEqual([
      'local.play:',
      'local.pause',
      'local.next',
      'local.previous',
      'local.seekTo:30',
    ]);
  });

  test('si empieza YouTube se pausa lo local y vuelve a mandar', async () => {
    const { owner, calls, youtube } = await setup(true);
    owner.playLocal('uno');
    calls.length = 0;

    youtube(false);

    expect(calls).toEqual(['local.pause']);
    expect(owner.current()).toBe('youtube');
    owner.next();
    expect(calls).toEqual(['local.pause', 'youtube.next']);
  });

  test('pausar lo local no reproduce YouTube solo', async () => {
    const { owner, calls, youtube } = await setup(true);
    owner.playLocal('uno');

    owner.pause();
    youtube(true);

    expect(calls).not.toContain('youtube.play');
    expect(owner.current()).toBe('local');
  });
});

import { expect, test } from '@playwright/test';

import { createLocalEngine, type EngineAudio } from './engine';

import type { LocalTrack } from './types';

const track = (n: number, available = true): LocalTrack => ({
  id: `track-${String(n).padStart(12, '0')}`,
  title: `T${n}`,
  artist: '',
  album: '',
  duration: 100,
  format: 'mp3',
  available,
});
const tracks = [track(1), track(2), track(3)];

const setup = (
  options: { youtubePlaying?: boolean; broken?: string[] } = {},
) => {
  const events: Record<string, (() => void)[]> = {};
  const fire = (type: string) =>
    events[type]?.forEach((listener) => listener());
  const log: string[] = [];
  const owners: string[] = [];
  const youtube = { paused: !options.youtubePlaying, pauses: 0 };
  let timer: (() => void) | undefined;
  const audio = {
    src: '',
    currentTime: 0,
    duration: 100,
    paused: true,
    play() {
      log.push(`play ${audio.src.split('/').at(-1)}`);
      if (options.broken?.some((id) => audio.src.endsWith(id)))
        return Promise.reject(
          Object.assign(new Error('x'), { name: 'NotSupportedError' }),
        );
      audio.paused = false;
      return Promise.resolve();
    },
    pause() {
      audio.paused = true;
    },
    load() {},
    removeAttribute() {
      audio.src = '';
    },
    addEventListener(type: string, listener: () => void) {
      (events[type] ??= []).push(listener);
    },
  };
  const engine = createLocalEngine({
    audio: audio satisfies EngineAudio,
    youtube: {
      pause: () => youtube.pauses++,
      isPaused: () => youtube.paused,
    },
    prepare: () => {},
    ownerChanged: (owner) => owners.push(owner),
    setTimer: (callback) => (timer = callback),
    clearTimer: () => (timer = undefined),
  });
  return {
    engine,
    audio,
    fire,
    log,
    owners,
    youtube,
    timeout: () => timer?.(),
  };
};

test('espera a que YouTube pause antes de sonar', () => {
  const { engine, audio, youtube, owners } = setup({ youtubePlaying: true });
  engine.play(tracks, tracks[1].id);
  expect(youtube.pauses).toBe(1);
  expect(audio.src).toBe('');
  expect(engine.state()).toMatchObject({ owner: 'youtube', waiting: true });
  expect(engine.isActive()).toBe(true);
  engine.youtubeStateChanged(true);
  expect(audio.src).toBe(`glassy-local://track/${tracks[1].id}`);
  expect(owners).toEqual(['local']);
});

test('si YouTube no pausa avisa y no arranca', () => {
  const { engine, audio, timeout } = setup({ youtubePlaying: true });
  engine.play(tracks);
  timeout();
  expect(engine.state()).toMatchObject({
    owner: 'youtube',
    waiting: false,
    warning: 'youtube-not-paused',
  });
  engine.youtubeStateChanged(true);
  expect(audio.src).toBe('');
});

test('pasa sola a la siguiente y se para al final sin repetir', () => {
  const { engine, audio, fire } = setup();
  engine.play(tracks);
  fire('ended');
  expect(engine.state().track?.title).toBe('T2');
  fire('ended');
  fire('ended');
  expect(engine.state().track?.title).toBe('T3');
  expect(audio.paused).toBe(true);
});

test('repetir una reinicia la misma; anterior reinicia pasados 3 s', () => {
  const { engine, audio, fire } = setup();
  engine.play(tracks, tracks[1].id, { repeat: 'one' });
  audio.currentTime = 100;
  fire('ended');
  expect(engine.state().track?.title).toBe('T2');
  expect(audio.currentTime).toBe(0);
  audio.currentTime = 10;
  engine.previous();
  expect(engine.state().track?.title).toBe('T2');
  engine.previous();
  expect(engine.state().track?.title).toBe('T1');
});

test('salta lo dañado con aviso', async () => {
  const { engine } = setup({ broken: [tracks[0].id] });
  engine.play(tracks);
  await Promise.resolve();
  await Promise.resolve();
  expect(engine.state()).toMatchObject({ warning: 'skipped' });
  expect(engine.state().track?.title).toBe('T2');
});

test('si fallan todas se para sin bucle, también con repetir todo', async () => {
  const { engine, audio, log } = setup({ broken: tracks.map((t) => t.id) });
  engine.play(tracks, undefined, { repeat: 'all' });
  await expect.poll(() => engine.state().warning).toBe('none-playable');
  expect(log).toHaveLength(3);
  expect(audio.src).toBe('');
  expect(engine.state().owner).toBe('youtube');
});

test('empieza por otra disponible aunque la pedida sea la última', () => {
  const { engine } = setup();
  engine.play([track(1), track(2, false)], track(2).id);
  expect(engine.state().track?.title).toBe('T1');
});

test('si empieza YouTube se pausa lo local y no vuelve solo', () => {
  const { engine, audio, owners, youtube } = setup();
  engine.play(tracks);
  engine.youtubeStateChanged(false);
  expect(audio.paused).toBe(true);
  expect(owners).toEqual(['local', 'youtube']);
  expect(engine.isActive()).toBe(false);
  engine.youtubeStateChanged(true);
  expect(audio.paused).toBe(true);
  expect(youtube.pauses).toBe(0);
});

test('pista no disponible: para y vacía el audio', () => {
  const { engine, audio } = setup();
  engine.play(tracks);
  engine.currentUnavailable();
  expect(audio.src).toBe('');
  expect(engine.state()).toMatchObject({
    owner: 'youtube',
    track: null,
    warning: 'unavailable',
  });
});

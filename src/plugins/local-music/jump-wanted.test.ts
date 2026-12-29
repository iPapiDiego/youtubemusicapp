import { expect, test } from '@playwright/test';

import { createLocalEngine, type EngineAudio } from './engine';

import type { LocalTrack } from './types';

const tracks: LocalTrack[] = [1, 2, 3, 4].map((n) => ({
  id: `track-${String(n).padStart(12, '0')}`,
  title: `T${n}`,
  artist: '',
  album: '',
  duration: 100,
  format: 'wma',
  available: true,
}));

const setup = (youtubePlaying = false) => {
  const wanted: string[][] = [];
  const audio: EngineAudio = {
    src: '',
    currentTime: 0,
    duration: 100,
    paused: true,
    play: () => Promise.resolve(),
    pause: () => {},
    load: () => {},
    removeAttribute: () => {},
    addEventListener: () => {},
  };
  const youtube = { paused: !youtubePlaying };
  const engine = createLocalEngine({
    audio,
    youtube: { pause: () => {}, isPaused: () => youtube.paused },
    prepare: () => {},
    ownerChanged: () => {},
    wanted: (ids) => wanted.push(ids),
    setTimer: () => 0,
    clearTimer: () => {},
  });
  return { engine, wanted, youtube };
};

const ids = (...indexes: number[]) => indexes.map((i) => tracks[i].id);

test('a jump asks for that song and the one after it', () => {
  const { engine, wanted } = setup();
  engine.play(tracks, tracks[0].id);
  engine.jump(tracks[2].id);
  expect(wanted.at(-1)).toEqual(ids(2, 3));
});

test('the next song follows the shuffled order after a jump', () => {
  const { engine, wanted } = setup();
  engine.play(tracks, tracks[0].id, { shuffle: true });
  const order = engine.state().order.map((track) => track.id);
  engine.jump(order[1]);
  expect(wanted.at(-1)).toEqual([order[1], order[2]]);
});

test('a jump announces while YouTube has not paused yet', () => {
  const { engine, wanted } = setup(true);
  engine.play(tracks, tracks[0].id);
  engine.jump(tracks[1].id);
  expect(engine.state().owner).toBe('youtube');
  expect(wanted.at(-1)).toEqual(ids(1, 2));
});

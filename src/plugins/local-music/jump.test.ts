import { expect, test } from '@playwright/test';

import { createLocalEngine, type EngineAudio } from './engine';

import type { LocalTrack } from './types';

const tracks: LocalTrack[] = [1, 2, 3, 4].map((n) => ({
  id: `track-${String(n).padStart(12, '0')}`,
  title: `T${n}`,
  artist: '',
  album: '',
  duration: 100,
  format: 'mp3',
  available: n !== 4,
}));

const setup = () => {
  const audio = {
    src: '',
    currentTime: 0,
    duration: 100,
    paused: true,
    play() {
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
    addEventListener() {},
  };
  return createLocalEngine({
    audio: audio satisfies EngineAudio,
    youtube: { pause: () => {}, isPaused: () => true },
    prepare: () => {},
    ownerChanged: () => {},
    setTimer: () => 0,
    clearTimer: () => {},
  });
};

test('jumps inside the queue without reshuffling it', () => {
  const engine = setup();
  engine.play(tracks, tracks[0].id, { shuffle: true });
  const order = engine.state().order;
  expect(order[0].id).toBe(tracks[0].id);
  expect(order.map((track) => track.id).sort()).toEqual(
    tracks.map((track) => track.id),
  );
  const target = order.find((track) => track.available && track !== order[0])!;
  engine.jump(target.id);
  expect(engine.state().track?.id).toBe(target.id);
  expect(engine.state().order).toBe(order);
});

test('ignores a jump to a song that is not available', () => {
  const engine = setup();
  engine.play(tracks, tracks[0].id);
  engine.jump(tracks[3].id);
  engine.jump('not-in-the-queue');
  expect(engine.state().track?.id).toBe(tracks[0].id);
});

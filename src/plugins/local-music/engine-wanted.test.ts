import { expect, test } from '@playwright/test';

import { createLocalEngine, type EngineAudio } from './engine';

import type { LocalTrack } from './types';

const track = (n: number): LocalTrack => ({
  id: `track-${String(n).padStart(12, '0')}`,
  title: `T${n}`,
  artist: '',
  album: '',
  duration: 100,
  format: 'wma',
  available: true,
});
const tracks = [track(1), track(2), track(3)];

test('F2 y F3: pide la actual y la siguiente; al parar, ninguna', () => {
  const wanted: string[][] = [];
  const events: Record<string, () => void> = {};
  const audio: EngineAudio = {
    src: '',
    currentTime: 0,
    duration: 100,
    paused: true,
    play: () => Promise.resolve(),
    pause: () => {},
    load: () => {},
    removeAttribute: () => {},
    addEventListener: (type, listener) => (events[type] = listener),
  };
  const engine = createLocalEngine({
    audio,
    youtube: { pause: () => {}, isPaused: () => true },
    prepare: () => {},
    ownerChanged: () => {},
    wanted: (ids) => wanted.push(ids),
    setTimer: () => 0,
    clearTimer: () => {},
  });
  engine.play(tracks, tracks[0].id);
  expect(wanted.at(-1)).toEqual([tracks[0].id, tracks[1].id]);
  events.ended();
  expect(wanted.at(-1)).toEqual([tracks[1].id, tracks[2].id]);
  engine.setRepeat('one');
  expect(wanted.at(-1)).toEqual([tracks[1].id]);
  engine.stop();
  expect(wanted.at(-1)).toEqual([]);
});

import { expect, test } from '@playwright/test';

import {
  durationParts,
  generatedCover,
  mosaicTracks,
  QUEUE_ROW,
  queueRowTop,
} from './logic';

import type { LocalTrack } from '../types';

const track = (id: string, album = ''): LocalTrack => ({
  id,
  title: id,
  artist: '',
  album,
  duration: 1,
  format: 'mp3',
  available: true,
});

test('splits the total duration into hours and rounded minutes', () => {
  expect(durationParts((3 * 3600) + (23 * 60) + 5)).toEqual({
    hours: 3,
    minutes: 23,
  });
  expect(durationParts(Number.NaN)).toEqual({ hours: 0, minutes: 0 });
});

test('builds the mosaic from four albums, or falls back to one cover', () => {
  const many = ['a', 'a', 'b', 'c', 'd', 'e'].map((album, index) =>
    track(`t${index}`, album),
  );
  expect(mosaicTracks(many).map((item) => item.id)).toEqual([
    't0',
    't2',
    't3',
    't4',
  ]);
  expect(mosaicTracks([track('x', 'a'), track('y', 'b')])).toHaveLength(1);
  expect(mosaicTracks([])).toEqual([]);
});

test('generates a stable local cover per song with no external reference', () => {
  const cover = generatedCover('abcdefghijklmnop');
  expect(cover).toBe(generatedCover('abcdefghijklmnop'));
  expect(cover).not.toBe(generatedCover('qrstuvwxyzabcdef'));
  expect(cover.startsWith('data:image/svg+xml')).toBe(true);
  expect(decodeURIComponent(cover)).not.toMatch(/href|<image|<text/);
});

test('leaves room around the current row of the queue', () => {
  expect(queueRowTop(0, 1)).toBe(0);
  expect(queueRowTop(1, 1)).toBeGreaterThan(QUEUE_ROW);
  expect(queueRowTop(2, 1) - queueRowTop(1, 1)).toBeGreaterThan(QUEUE_ROW);
  expect(queueRowTop(2, -1)).toBe(2 * QUEUE_ROW);
});

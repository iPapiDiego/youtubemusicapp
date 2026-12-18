import { expect, test } from '@playwright/test';
import { artworkCandidates, loadArtwork } from './artwork';

test('orders video candidates then real thumbnails by size', () => {
  expect(artworkCandidates([
    { url: 'https://i.ytimg.com/vi/example/hqdefault.jpg?x=1', width: 320, height: 180 },
    { url: 'https://example.com/small.jpg', width: 10, height: 10 },
  ])).toEqual([
    'https://i.ytimg.com/vi/example/maxresdefault.jpg',
    'https://i.ytimg.com/vi/example/sddefault.jpg',
    'https://i.ytimg.com/vi/example/hqdefault.jpg',
    'https://i.ytimg.com/vi/example/hqdefault.jpg?x=1',
    'https://example.com/small.jpg',
  ]);
});

test('falls past an error and a 120 pixel placeholder', async () => {
  const attempted: string[] = [];
  const factory = () => {
    const image = { onload: null as (() => void) | null, onerror: null as (() => void) | null, naturalWidth: 0,
      set src(value: string) { attempted.push(value); queueMicrotask(() => { image.naturalWidth = value === 'placeholder' ? 120 : 480; if (value === 'error') image.onerror?.(); else image.onload?.(); }); },
    };
    return image as unknown as HTMLImageElement;
  };
  expect(await loadArtwork(['error', 'placeholder', 'good'], factory)).toBe('good');
  expect(attempted).toEqual(['error', 'placeholder', 'good']);
  expect(await loadArtwork(['error', 'placeholder'], factory)).toBeNull();
});

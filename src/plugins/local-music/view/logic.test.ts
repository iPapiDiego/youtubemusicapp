import { expect, test } from '@playwright/test';

import {
  ensureSingleEntry,
  isLibraryData,
  formatTime,
  loadAllTracks,
  ROW_HEIGHT,
  rowDuration,
  rowKeyTarget,
  virtualRange,
  WARNING_KEYS,
} from './logic';

import en from '../../../i18n/resources/en.json' with { type: 'json' };
import es from '../../../i18n/resources/es.json' with { type: 'json' };

import type { LocalTrack } from '../types';

const tracks: LocalTrack[] = Array.from({ length: 450 }, (_, n) => ({
  id: `track-${String(n).padStart(12, '0')}`,
  title: `T${n}`,
  artist: '',
  album: '',
  duration: 1,
  format: 'mp3',
  available: true,
}));
const page = (query: { offset?: number; limit?: number }) =>
  Promise.resolve({
    tracks: tracks.slice(query.offset, query.offset! + query.limit!),
    total: tracks.length,
  });

test('loadAllTracks junta las páginas y enseña la primera antes', async () => {
  const partial: number[] = [];
  const all = await loadAllTracks(
    page,
    {},
    () => true,
    (list) => partial.push(list.length),
  );
  expect(all?.length).toBe(450);
  expect(partial).toEqual([200]);
});

test('loadAllTracks se abandona si la consulta cambió', async () => {
  let calls = 0;
  const all = await loadAllTracks(
    (query) => {
      calls++;
      return page(query);
    },
    {},
    () => false,
  );
  expect(all).toBeUndefined();
  expect(calls).toBe(1);
});

test('virtualRange pinta solo lo visible y no se sale', () => {
  const middle = virtualRange(10_000, 5000 * ROW_HEIGHT, 900);
  expect(middle.first).toBe(4994);
  expect(middle.last - middle.first).toBeLessThan(30);
  expect(virtualRange(10_000, -400, 900).first).toBe(0);
  expect(virtualRange(3, 0, 900)).toEqual({ first: 0, last: 3 });
  // Al filtrar, el desplazamiento viejo puede quedar más allá del final.
  expect(virtualRange(3, 9000, 900)).toEqual({ first: 3, last: 3 });
});

test('tiempos', () => {
  expect(formatTime(75.9)).toBe('1:15');
  expect(formatTime(3661)).toBe('1:01:01');
  expect(formatTime(Number.NaN)).toBe('0:00');
  expect(rowDuration(0)).toBe('');
});

test('teclas de la lista', () => {
  expect(rowKeyTarget('ArrowDown', 0, 3, 10)).toBe(1);
  expect(rowKeyTarget('ArrowUp', 0, 3, 10)).toBe(0);
  expect(rowKeyTarget('End', 0, 3, 10)).toBe(2);
  expect(rowKeyTarget('Enter', 0, 3, 10)).toBeNull();
});

test('la entrada del menú se inserta una sola vez', () => {
  const items: string[] = ['inicio'];
  const host = {
    find: () => items.filter((item) => item.startsWith('local')),
    create: () => 'local',
    append: (entry: string) => items.push(entry),
    remove: (entry: string) => items.splice(items.lastIndexOf(entry), 1),
  };
  ensureSingleEntry(host);
  ensureSingleEntry(host);
  expect(items).toEqual(['inicio', 'local']);
  items.push('local');
  ensureSingleEntry(host);
  expect(items).toEqual(['inicio', 'local']);
});

test('cada aviso tiene texto en español y en inglés', () => {
  for (const resource of [es, en]) {
    const view = resource.plugins['local-music'].view as Record<string, string>;
    for (const key of Object.values(WARNING_KEYS))
      expect(view[key]).toBeTruthy();
  }
  expect(Object.keys(es.plugins['local-music'].view)).toEqual(
    Object.keys(en.plugins['local-music'].view),
  );
});

test('«Biblioteca» se reconoce sin depender del idioma', () => {
  expect(isLibraryData({ targetId: 'library-guide-item' })).toBe(true);
  expect(isLibraryData({ icon: { iconType: 'TAB_BOOKMARK' } })).toBe(true);
  expect(isLibraryData({ icon: { iconType: 'TAB_HOME' } })).toBe(false);
  expect(isLibraryData(undefined)).toBe(false);
});

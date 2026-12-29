import { expect, test } from '@playwright/test';

import { loadIndex, saveIndex } from './index-store';
import { scanFolders } from './library';
import { load, put, tempDir, wav } from './test-fixtures';

import type { LibraryIndex } from './types';

interface FileNameModule {
  namesFromFile: (name: string) => { title: string; artist: string };
}

const names = async (name: string) =>
  (await load<FileNameModule>('file-name')).namesFromFile(name);

const split: [string, string, string][] = [
  ['a-ha - Take On Me (Official Video)', 'a-ha', 'Take On Me'],
  ['AB Logic - The Hitman', 'AB Logic', 'The Hitman'],
  [
    'Afrojack & Steve Aoki feat. Miss Palmer - No Beef [official video 2011]',
    'Afrojack & Steve Aoki feat. Miss Palmer',
    'No Beef',
  ],
  ['Alphaville - Forever Young ~Official Video', 'Alphaville', 'Forever Young'],
  [
    "AronChupa - I'm an Albatraoz (Official Music Video)",
    'AronChupa',
    "I'm an Albatraoz",
  ],
  [
    'Benny Benassi - California Dreaming 2004(Remix)',
    'Benny Benassi',
    'California Dreaming 2004(Remix)',
  ],
  [
    'Cartouche - Touch The Sky (Live on Electric Circus 1994)',
    'Cartouche',
    'Touch The Sky (Live on Electric Circus 1994)',
  ],
  ['Mago de Oz - Fiesta Pagana HD (Video Oficial)', 'Mago de Oz', 'Fiesta Pagana HD'],
  ['Maria - Blondie - With Lyrics', '', 'Maria - Blondie - With Lyrics'],
  ["DEXY'S MIDNIGHT RUNNERS  - COME ON  EILEEN (HD)", "DEXY'S MIDNIGHT RUNNERS", 'COME ON  EILEEN (HD)'],
  ['Artista - Tema [Lyrics]', 'Artista', 'Tema'],
  ['Artista - Tema (Official Lyric Video) (Remastered)', 'Artista', 'Tema (Remastered)'],
  ['Artista - Tema (feat. Otro) [HQ Music Video]', 'Artista', 'Tema (feat. Otro)'],
  ['Masterboy - Land Of Dreaming (16-9 HD) -1996-', 'Masterboy', 'Land Of Dreaming (16-9 HD) -1996-'],
];

// El resto de los 18 nombres de la muestra.
split.push(
  [
    '2 Brothers on the 4th floor - Dreams (Will come alive) 1994',
    '2 Brothers on the 4th floor',
    'Dreams (Will come alive) 1994',
  ],
  ['Aqua - Roses Are Red', 'Aqua', 'Roses Are Red'],
  ['Backstreet Boys - Everybody', 'Backstreet Boys', 'Everybody'],
  ['Baltimora - Tarzan Boy', 'Baltimora', 'Tarzan Boy'],
  ['Barcode Brothers - Flute', 'Barcode Brothers', 'Flute'],
  ['Bloodhound Gang - The Bad Touch', 'Bloodhound Gang', 'The Bad Touch'],
  ['Bob Sinclar - Love Generation', 'Bob Sinclar', 'Love Generation'],
  ["Bon Jovi - Livin' On A Prayer", 'Bon Jovi', "Livin' On A Prayer"],
  ['Boston - More Than A Feeling', 'Boston', 'More Than A Feeling'],
);

const untouched = [
  'Autocontrol Por tu amor',
  'the-cranberries-when-youre-gone',
  'Green Day - Basket Case - [HQ]',
  '-SERA PORQUE TE AMO- - RICCHI E POVERI - 1981 (REMASTERIZADO)',
  'Sweet Dreams (Are Made Of This) (Official Video)',
  ' - Solo título',
  'Solo artista - ',
  'Artista - (Official Video)',
  'Beat_Your_Competition',
];

test.describe('nombres a partir del archivo', () => {
  test('separa «Artista - Título» y quita coletillas de vídeo', async () => {
    for (const [name, artist, title] of split)
      expect(await names(name), name).toEqual({ artist, title });
  });

  test('un nombre ambiguo se queda como está', async () => {
    for (const name of untouched)
      expect(await names(name), name).toEqual({ artist: '', title: name });
  });

  test('el escaneo lo aplica solo sin título ni artista, sin tocar el archivo', async () => {
    const root = await tempDir();
    await put(root, 'a-ha - Take On Me (Official Video).wav', wav());
    await put(
      root,
      'x - y.wav',
      wav(0.001, { title: 'Etiqueta', artist: '', album: '' }),
    );

    const index = await scanFolders([root]);

    expect(
      index.entries.map(({ title, artist }) => ({ title, artist })).sort((a, b) =>
        a.title.localeCompare(b.title),
      ),
    ).toEqual([
      { title: 'Etiqueta', artist: '' },
      { title: 'Take On Me', artist: 'a-ha' },
    ]);
  });

  test('un índice antiguo se actualiza al cargarlo y conserva los ids', async () => {
    const entry = {
      id: 'abcdefghijklmnopqrstuvwx',
      title: 'a-ha - Take On Me (Official Video)',
      artist: '',
      album: '',
      duration: 1,
      format: 'mp3' as const,
      available: true,
      root: '/musica',
      relativePath: 'sub/a-ha - Take On Me (Official Video).mp3',
      size: 1,
      mtimeMs: 1,
    };
    const tagged = { ...entry, id: 'x'.repeat(24), title: 'A - B', artist: '' };
    const old: LibraryIndex = { version: 1, entries: [entry, tagged] };
    const file = `${await tempDir()}/index.json`;
    await saveIndex(file, old);

    const index = await loadIndex(file);

    expect(index?.entries).toEqual([
      { ...entry, title: 'Take On Me', artist: 'a-ha' },
      tagged,
    ]);
  });
});

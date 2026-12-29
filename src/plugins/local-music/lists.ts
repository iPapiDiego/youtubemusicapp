// Cada carpeta es una lista: se deduce del índice, solo en el proceso principal.
// Las subcarpetas de primer nivel con música son listas propias y las canciones
// sueltas de la raíz forman la lista de la carpeta añadida.
import { createHash } from 'node:crypto';
import path from 'node:path';

import { mosaicIds } from './mosaic';

import type { IndexEntry, LocalList } from './types';

export interface ListRoot {
  id: string;
  path: string;
  available: boolean;
}

/** Primer tramo de la ruta relativa; '' para las canciones sueltas. */
export const listSegment = (relativePath: string) => {
  const cut = relativePath.indexOf(path.sep);
  return cut < 0 ? '' : relativePath.slice(0, cut);
};

/**
 * Opaco y estable: sale del id aleatorio de la carpeta y del nombre de la
 * subcarpeta, que así no llega a la vista.
 */
export const listId = (rootId: string, segment: string) =>
  createHash('sha256')
    .update(`${rootId}\0${segment}`)
    .digest('base64url')
    .slice(0, 24);

const nameOf = (folder: string) => path.basename(folder) || 'Música';

interface Group {
  root: ListRoot;
  segment: string;
  entries: IndexEntry[];
}

/** Los nombres repetidos llevan el de la carpeta que los contiene. */
const labels = (groups: Group[]) => {
  const folders = groups.map(({ root, segment }) =>
    segment ? path.join(root.path, segment) : root.path,
  );
  const names = folders.map(nameOf);
  const count = (values: string[]) => {
    const seen = new Map<string, number>();
    for (const value of values) {
      const key = value.toLocaleLowerCase();
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
    return (value: string) => seen.get(value.toLocaleLowerCase())!;
  };
  const sameName = count(names);
  const details = folders.map((folder, i) =>
    sameName(names[i]) > 1 ? path.basename(path.dirname(folder)) : '',
  );
  // Si aun así coinciden, un número: nunca se enseña más de la ruta.
  const samePair = count(names.map((name, i) => `${name}\0${details[i]}`));
  const used = new Map<string, number>();
  return names.map((name, i) => {
    const key = `${name}\0${details[i]}`.toLocaleLowerCase();
    if (samePair(key) < 2) return { name, detail: details[i] };
    const n = (used.get(key) ?? 0) + 1;
    used.set(key, n);
    return { name, detail: [details[i], String(n)].filter(Boolean).join(' ') };
  });
};

const collator = new Intl.Collator(undefined, {
  sensitivity: 'base',
  numeric: true,
});

export const buildLists = (
  roots: readonly ListRoot[],
  entries: readonly IndexEntry[],
): LocalList[] => {
  const groups: Group[] = [];
  for (const root of roots) {
    const bySegment = new Map<string, IndexEntry[]>();
    for (const entry of entries) {
      if (entry.root !== root.path) continue;
      const segment = listSegment(entry.relativePath);
      const list = bySegment.get(segment);
      if (list) list.push(entry);
      else bySegment.set(segment, [entry]);
    }
    // Una carpeta sin canciones también sale: hay que poder quitarla.
    if (!bySegment.size) bySegment.set('', []);
    for (const [segment, list] of bySegment)
      groups.push({ root, segment, entries: list });
  }
  const names = labels(groups);
  return groups
    .map(({ root, segment, entries: list }, i): LocalList => {
      return {
        id: listId(root.id, segment),
        ...names[i],
        folderId: root.id,
        folderName: nameOf(root.path),
        subfolder: segment !== '',
        count: list.length,
        duration: list.reduce((sum, entry) => sum + entry.duration, 0),
        available:
          root.available &&
          (!list.length || list.some((entry) => entry.available)),
        covers: mosaicIds(list),
      };
    })
    .sort(
      (a, b) =>
        collator.compare(a.name, b.name) ||
        collator.compare(a.detail, b.detail) ||
        a.id.localeCompare(b.id),
    );
};

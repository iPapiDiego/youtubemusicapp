import { randomBytes } from 'node:crypto';
import { opendir, lstat } from 'node:fs/promises';
import path from 'node:path';

import { openAuthorizedFile, parseAuthorizedFile } from './authorized-file';
import { decodeTrack } from './entities';
import { withFileNames } from './file-name';
import { sniffContainer } from './sniff';

import type {
  IndexEntry,
  LibraryIndex,
  LocalFormat,
  LocalTrack,
  ScanOptions,
} from './types';

const formats: Record<string, LocalFormat> = {
  '.mp3': 'mp3',
  '.m4a': 'm4a',
  '.aac': 'm4a',
  '.flac': 'flac',
  '.wav': 'wav',
  '.ogg': 'ogg',
  '.opus': 'opus',
  '.wma': 'wma',
  '.aif': 'aiff',
  '.aiff': 'aiff',
  '.aifc': 'aiff',
  '.ape': 'ape',
};
const containers = { asf: 'wma', aiff: 'aiff', ape: 'ape' } as const;

/** El formato según el contenido; si no dice nada, según la extensión. */
const formatOf = async (
  source: { path: string; root: string },
  byName: LocalFormat,
): Promise<LocalFormat> => {
  const file = await openAuthorizedFile(source);
  try {
    const container = await sniffContainer(file);
    return container === 'asf' || container === 'aiff' || container === 'ape'
      ? containers[container]
      : byName;
  } finally {
    await file.close();
  }
};
const publicTrack = ({
  id,
  title,
  artist,
  album,
  duration,
  format,
  available,
}: IndexEntry): LocalTrack =>
  decodeTrack({
    id,
    title,
    artist,
    album,
    duration,
    format,
    available,
  });

export const scanFolders = async (
  roots: string[],
  options: ScanOptions = {},
): Promise<LibraryIndex> => {
  const previous = options.previous ?? { version: 1, entries: [] };
  // Por ruta completa: la misma canción conserva su id aunque cambie de raíz.
  const old = new Map(
    previous.entries.map((e) => [path.join(e.root, e.relativePath), e]),
  );
  const all = new Set(roots);
  const unreadable: string[] = [];
  const empty: string[] = [];
  const entries: IndexEntry[] = [];
  let batch: LocalTrack[] = [];
  const deliver = () => {
    if (batch.length) options.onBatch?.(batch);
    batch = [];
  };
  const add = (entry: IndexEntry) => {
    entries.push(entry);
    batch.push(publicTrack(entry));
    if (batch.length >= 250) deliver();
  };
  for (const root of all) {
    if (options.signal?.aborted) return previous;
    const start = entries.length;
    const directories = [''];
    // Rutas relativas que no se pudieron leer; '' es la raíz entera.
    const failed: string[] = [];
    let items = 0;
    try {
      const info = await lstat(root);
      if (!info.isDirectory() || info.isSymbolicLink())
        throw new Error('Unavailable');
    } catch {
      directories.length = 0;
      failed.push('');
    }
    while (directories.length && !options.signal?.aborted) {
      const relativeDir = directories.pop()!;
      try {
        const dir = await opendir(path.join(root, relativeDir));
        for await (const item of dir) {
          if (options.signal?.aborted) break;
          if (item.name.startsWith('.')) continue;
          items++;
          if (item.isSymbolicLink()) continue;
          const relativePath = path.join(relativeDir, item.name);
          if (item.isDirectory()) {
            // Una carpeta elegida dentro de otra la recorre solo ella.
            if (!all.has(path.join(root, relativePath)))
              directories.push(relativePath);
            continue;
          }
          if (!item.isFile()) continue;
          const extension = path.extname(item.name).toLowerCase();
          const byName = formats[extension];
          if (!byName) continue;
          try {
            const file = path.join(root, relativePath);
            const info = await lstat(file);
            if (!info.isFile() || info.isSymbolicLink()) continue;
            const prior = old.get(file);
            if (
              prior &&
              prior.available &&
              info.size === prior.size &&
              info.mtimeMs === prior.mtimeMs
            ) {
              add({
                ...prior,
                root,
                relativePath,
                available: info.size > 0,
              });
              continue;
            }
            let title = path.basename(item.name, path.extname(item.name));
            let artist = '';
            let album = '';
            let duration = 0;
            let format = byName;
            let available = info.size > 0;
            let tagged = false;
            if (available) {
              try {
                format = await formatOf({ path: file, root }, byName);
                const metadata = await parseAuthorizedFile(
                  { path: file, root },
                  {
                    skipCovers: true,
                    maxMemoryAllocation: 4 * 1024 * 1024,
                    // Ogg guarda la duración en la última página; con acceso
                    // aleatorio se busca al final sin leer el audio.
                    duration: format === 'ogg' || format === 'opus',
                  },
                );
                if (metadata.format.codec === 'ALAC') format = 'alac';
                tagged = Boolean(
                  metadata.common.title || metadata.common.artist,
                );
                title = (metadata.common.title || title).slice(0, 1024);
                artist = (metadata.common.artist || '').slice(0, 1024);
                album = (metadata.common.album || '').slice(0, 1024);
                const seconds = metadata.format.duration;
                duration =
                  typeof seconds === 'number' &&
                  Number.isFinite(seconds) &&
                  seconds >= 0
                    ? seconds
                    : 0;
              } catch {
                available = false;
              }
            }
            const entry: IndexEntry = {
              id: prior?.id ?? randomBytes(18).toString('base64url'),
              title,
              artist,
              album,
              duration,
              format,
              available,
              root,
              relativePath,
              size: info.size,
              mtimeMs: info.mtimeMs,
            };
            add(tagged ? entry : withFileNames(entry));
          } catch {
            failed.push(relativePath);
          }
        }
      } catch (error) {
        failed.push(relativeDir);
        const { code } = error as NodeJS.ErrnoException;
        if (!relativeDir && (code === 'EACCES' || code === 'EPERM'))
          unreadable.push(root);
      }
    }
    if (failed.length) {
      const seen = new Set(entries.slice(start).map((e) => e.relativePath));
      const lost = ({ relativePath }: IndexEntry) =>
        failed.some(
          (part) =>
            !part ||
            relativePath === part ||
            relativePath.startsWith(`${part}${path.sep}`),
        );
      for (const entry of previous.entries)
        if (entry.root === root && !seen.has(entry.relativePath) && lost(entry))
          add({ ...entry, available: false });
    } else if (!items) empty.push(root);
  }
  if (options.signal?.aborted) return previous;
  deliver();
  return {
    version: 1,
    entries,
    ...(unreadable.length ? { unreadable } : undefined),
    ...(empty.length ? { empty } : undefined),
  };
};

import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { opendir, lstat, open, realpath } from 'node:fs/promises';
import path from 'node:path';

import { parseStream } from 'music-metadata/node';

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
};
const publicTrack = ({
  id,
  title,
  artist,
  album,
  duration,
  format,
  available,
}: IndexEntry): LocalTrack => ({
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
  const old = new Map(
    previous.entries.map((e) => [`${e.root}\0${e.relativePath}`, e]),
  );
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
  for (const root of new Set(roots)) {
    if (options.signal?.aborted) return previous;
    const start = entries.length;
    const directories = [''];
    let failed = false;
    let canonicalRoot: string;
    try {
      canonicalRoot = await realpath(root);
    } catch {
      canonicalRoot = '';
    }
    while (directories.length && !options.signal?.aborted) {
      const relativeDir = directories.pop()!;
      try {
        const dir = await opendir(path.join(root, relativeDir));
        for await (const item of dir) {
          if (options.signal?.aborted) break;
          if (item.name.startsWith('.') || item.isSymbolicLink()) continue;
          const relativePath = path.join(relativeDir, item.name);
          if (item.isDirectory()) {
            directories.push(relativePath);
            continue;
          }
          if (!item.isFile()) continue;
          const extension = path.extname(item.name).toLowerCase();
          const format = formats[extension];
          if (!format) continue;
          try {
            const file = path.join(root, relativePath);
            const info = await lstat(file);
            if (!info.isFile() || info.isSymbolicLink()) continue;
            const prior = old.get(`${root}\0${relativePath}`);
            if (
              prior &&
              info.size === prior.size &&
              info.mtimeMs === prior.mtimeMs
            ) {
              add({ ...prior, available: info.size > 0 });
              continue;
            }
            let title = path.basename(item.name, path.extname(item.name));
            let artist = '';
            let album = '';
            let duration = 0;
            let available = info.size > 0;
            if (available) {
              try {
                const real = await realpath(file);
                const relative = path.relative(canonicalRoot, real);
                if (
                  !canonicalRoot ||
                  relative === '..' ||
                  relative.startsWith(`..${path.sep}`) ||
                  path.isAbsolute(relative)
                )
                  throw new Error('Outside library');
                const handle = await open(
                  file,
                  constants.O_RDONLY | constants.O_NOFOLLOW,
                );
                try {
                  const opened = await handle.stat();
                  if (
                    !opened.isFile() ||
                    opened.dev !== info.dev ||
                    opened.ino !== info.ino
                  )
                    throw new Error('File changed');
                  const stream = handle.createReadStream({ autoClose: false });
                  try {
                    const metadata = await parseStream(
                      stream,
                      { path: file, size: opened.size },
                      { skipCovers: true },
                    );
                    title = metadata.common.title || title;
                    artist = metadata.common.artist || '';
                    album = metadata.common.album || '';
                    duration = metadata.format.duration ?? 0;
                  } finally {
                    stream.destroy();
                  }
                } finally {
                  await handle.close();
                }
              } catch {
                available = false;
              }
            }
            add({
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
            });
          } catch {
            failed = true;
          }
        }
      } catch {
        failed = true;
      }
    }
    if (failed) {
      const seen = new Set(entries.slice(start).map((e) => e.relativePath));
      for (const entry of previous.entries)
        if (entry.root === root && !seen.has(entry.relativePath))
          add({ ...entry, available: false });
    }
  }
  if (options.signal?.aborted) return previous;
  deliver();
  return { version: 1, entries };
};

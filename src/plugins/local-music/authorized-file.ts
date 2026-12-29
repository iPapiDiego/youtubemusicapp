import { constants } from 'node:fs';
import { lstat, open, realpath, type FileHandle } from 'node:fs/promises';
import path from 'node:path';

import {
  parseFromTokenizer,
  type IOptions,
  type IAudioMetadata,
} from 'music-metadata';
import {
  AbstractRandomAccessTokenizer,
  EndOfStreamError,
  type INormalizedReadChunkOptions,
} from 'strtok3';

import type { MediaSource } from './types';

const inside = (root: string, target: string): boolean => {
  const relative = path.relative(root, target);
  return (
    relative !== '' &&
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
};

/** Paths never leave the main process or scanner; the descriptor is the authority. */
export const openAuthorizedFile = async (
  source: MediaSource,
): Promise<FileHandle> => {
  if (!inside(source.root, source.path)) throw new Error('Unavailable');
  const rootStat = await lstat(source.root);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink())
    throw new Error('Unavailable');
  const canonicalRoot = await realpath(source.root);
  let component = source.root;
  for (const part of path.relative(source.root, source.path).split(path.sep)) {
    component = path.join(component, part);
    if ((await lstat(component)).isSymbolicLink())
      throw new Error('Unavailable');
  }
  const canonicalFile = await realpath(source.path);
  if (!inside(canonicalRoot, canonicalFile)) throw new Error('Unavailable');
  const before = await lstat(source.path);
  if (!before.isFile()) throw new Error('Unavailable');
  const file = await open(
    source.path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const after = await file.stat();
    if (!after.isFile() || before.dev !== after.dev || before.ino !== after.ino)
      throw new Error('Unavailable');
    return file;
  } catch (error) {
    await file.close();
    throw error;
  }
};

let measuredBytes = 0;
export const getMetadataBytesRead = (): number => measuredBytes;

class OpenFileTokenizer extends AbstractRandomAccessTokenizer {
  fileInfo: { path: string; size: number };
  constructor(file: FileHandle, filePath: string, size: number) {
    super();
    this.file = file;
    this.fileInfo = { path: filePath, size };
  }
  private readonly file: FileHandle;
  protected async readAt(
    target: Uint8Array,
    options: INormalizedReadChunkOptions,
  ): Promise<number> {
    let count = 0;
    while (count < options.length) {
      const { bytesRead } = await this.file.read(
        target,
        count,
        options.length - count,
        options.position + count,
      );
      measuredBytes += bytesRead;
      count += bytesRead;
      if (!bytesRead) break;
    }
    if (count < options.length && !options.mayBeLess)
      throw new EndOfStreamError();
    return count;
  }
  protected async closeOnce(): Promise<void> {
    try {
      await this.file.close();
    } finally {
      await super.closeOnce();
    }
  }
}

/** Seekable metadata parsing skips audio payload instead of reading it linearly. */
export const parseAuthorizedFile = async (
  source: MediaSource,
  options: IOptions,
  signal?: AbortSignal,
): Promise<IAudioMetadata> => {
  const file = await openAuthorizedFile(source);
  let tokenizer: OpenFileTokenizer | undefined;
  try {
    const { size } = await file.stat();
    tokenizer = new OpenFileTokenizer(file, source.path, size);
    const abort = () => {
      tokenizer?.abort().catch(() => undefined);
    };
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    try {
      return await parseFromTokenizer(tokenizer, options);
    } finally {
      signal?.removeEventListener('abort', abort);
    }
  } finally {
    if (tokenizer) await tokenizer.close();
    else await file.close();
  }
};

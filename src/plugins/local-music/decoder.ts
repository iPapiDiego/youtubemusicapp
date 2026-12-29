import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { constants, rmSync } from 'node:fs';
import {
  access,
  chmod,
  lstat,
  mkdir,
  open,
  rm,
  unlink,
  type FileHandle,
} from 'node:fs/promises';
import path from 'node:path';

import { openAuthorizedFile, parseAuthorizedFile } from './authorized-file';
import { isProtectedAsf, sniffContainer, type Container } from './sniff';

import type { MediaSource } from './types';

export type DecodeErrorCode =
  | 'missing'
  | 'drm'
  | 'failed'
  | 'timeout'
  | 'too-large'
  | 'too-long'
  | 'cancelled';

export class DecodeError extends Error {
  constructor(readonly code: DecodeErrorCode) {
    super(`Local audio unavailable: ${code}`);
  }
}

export interface DecoderOptions {
  /** `undefined`: no hay FFmpeg; lo que lo necesite falla. */
  binary: string | undefined;
  /** Carpeta privada: se vacía al crear el decodificador y al parar. */
  dir: string;
  /** La que suena y la siguiente. */
  maxEntries?: number;
  maxFileBytes?: number;
  maxDurationSeconds?: number;
  timeoutMs?: number;
}

export interface Decoder {
  /**
   * `undefined`: Electron abre el archivo tal cual. Si no, un descriptor del
   * WAV temporal (lo cierra quien lo pide). Rechaza si no se puede decodificar.
   */
  open(id: string, source: MediaSource): Promise<FileHandle | undefined>;
  /** Deja lista una pista antes de que haga falta; no falla nunca. */
  prepare(id: string, source: MediaSource): Promise<void>;
  /** Cancela y borra todo lo que no esté en la lista. */
  retain(ids: readonly string[]): Promise<void>;
  clear(): Promise<void>;
  stop(): Promise<void>;
  /** Para la salida de la app, que no espera promesas. */
  destroySync(): void;
}

export interface DecoderModule {
  createDecoder: (options: DecoderOptions) => Decoder;
}

interface Entry {
  stamp: string;
  file: string;
  abort: AbortController;
  done: Promise<void>;
}

const demuxers: Record<Exclude<Container, 'other'>, string> = {
  asf: 'asf',
  aiff: 'aiff',
  ape: 'ape',
  mp4: 'mov',
};

/** Qué es y cómo se decodifica; `undefined` si Electron lo abre solo. */
const inspect = async (source: MediaSource, input: FileHandle) => {
  const container = await sniffContainer(input);
  if (container === 'other') return undefined;
  if (container === 'asf' && (await isProtectedAsf(input)))
    throw new DecodeError('drm');
  const metadata = await parseAuthorizedFile(source, {
    skipCovers: true,
    maxMemoryAllocation: 4 * 1024 * 1024,
  }).catch(() => undefined);
  // En MP4 solo ALAC: AAC y el resto los abre Chromium.
  if (container === 'mp4' && metadata?.format.codec !== 'ALAC')
    return undefined;
  return {
    demuxer: demuxers[container],
    duration: metadata?.format.duration,
    bits: metadata?.format.bitsPerSample ?? 16,
  };
};

export const createDecoder = ({
  binary,
  dir,
  maxEntries = 2,
  maxFileBytes = 1536 * 1024 * 1024,
  maxDurationSeconds = 2 * 60 * 60,
  timeoutMs = 3 * 60 * 1000,
}: DecoderOptions): Decoder => {
  const entries = new Map<string, Entry>();
  const children = new Set<ChildProcess>();
  let generation = 0;
  let keep = new Set<string>();
  let stopped = false;

  // Lo que dejara un cierre brusco se borra antes de escribir nada.
  const ready = (async () => {
    const found = await lstat(dir).catch(() => undefined);
    if (found?.isSymbolicLink()) await unlink(dir);
    else if (found) await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await chmod(dir, 0o700);
  })();
  ready.catch(() => undefined);

  const drop = async (id: string) => {
    const entry = entries.get(id);
    if (!entry) return;
    entries.delete(id);
    entry.abort.abort();
    await entry.done.catch(() => undefined);
    await rm(entry.file, { force: true });
  };

  const run = async (
    input: FileHandle,
    output: FileHandle,
    info: { demuxer: string; bits: number },
    signal: AbortSignal,
  ) => {
    if (signal.aborted) throw new DecodeError('cancelled');
    // Entrada y salida por descriptor: FFmpeg no ve ninguna ruta ni puede
    // abrir otra cosa (ni archivos ni red).
    const args = [
      '-nostdin',
      '-hide_banner',
      '-loglevel',
      'quiet',
      '-protocol_whitelist',
      'fd',
      '-f',
      info.demuxer,
      '-fd',
      '0',
      '-i',
      'fd:',
      '-map',
      '0:a:0',
      '-vn',
      '-sn',
      '-dn',
      '-map_metadata',
      '-1',
      '-t',
      String(maxDurationSeconds),
      '-fs',
      String(Math.floor(maxFileBytes)),
      '-c:a',
      info.bits > 16 ? 'pcm_s24le' : 'pcm_s16le',
      '-f',
      'wav',
      '-fd',
      '1',
      'fd:',
    ];
    const child = spawn(binary!, args, {
      shell: false,
      env: {},
      stdio: [input.fd, output.fd, 'ignore'],
    });
    children.add(child);
    let timedOut = false;
    const kill = () => child.kill('SIGKILL');
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, timeoutMs);
    signal.addEventListener('abort', kill, { once: true });
    try {
      const exit = await new Promise<number | null>((resolve, reject) => {
        child.once('error', reject);
        child.once('close', resolve);
      }).catch(() => {
        throw new DecodeError('missing');
      });
      if (signal.aborted) throw new DecodeError('cancelled');
      if (timedOut) throw new DecodeError('timeout');
      if (exit !== 0) throw new DecodeError('failed');
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', kill);
      children.delete(child);
    }
    const { size } = await output.stat();
    if (size >= maxFileBytes) throw new DecodeError('too-large');
    // Una cabecera WAV sin audio no es una canción.
    if (size <= 100) throw new DecodeError('failed');
  };

  const decode = async (
    source: MediaSource,
    file: string,
    signal: AbortSignal,
    info: { demuxer: string; bits: number },
  ) => {
    await access(binary!, constants.X_OK).catch(() => {
      throw new DecodeError('missing');
    });
    const input = await openAuthorizedFile(source);
    try {
      const output = await open(file, 'wx', 0o600);
      try {
        await run(input, output, info, signal);
      } catch (error) {
        await rm(file, { force: true });
        throw error;
      } finally {
        await output.close();
      }
    } finally {
      await input.close();
    }
  };

  const decoded = async (
    id: string,
    source: MediaSource,
  ): Promise<Entry | undefined> => {
    const started = generation;
    await ready;
    const input = await openAuthorizedFile(source);
    let info: Awaited<ReturnType<typeof inspect>>;
    let stamp: string;
    try {
      const stat = await input.stat();
      stamp = [stat.dev, stat.ino, stat.size, stat.mtimeMs].join(':');
      const cached = entries.get(id);
      if (cached?.stamp === stamp) {
        // La usada más recientemente queda al final.
        entries.delete(id);
        entries.set(id, cached);
        await cached.done;
        return cached;
      }
      info = await inspect(source, input);
    } finally {
      await input.close();
    }
    if (!info) return undefined;
    if (!binary) throw new DecodeError('missing');
    if ((info.duration ?? 0) > maxDurationSeconds)
      throw new DecodeError('too-long');
    if (stopped || (started !== generation && !keep.has(id)))
      throw new DecodeError('cancelled');

    const current = entries.get(id);
    if (current?.stamp === stamp) {
      await current.done;
      return current;
    }
    const stale = current ? [id] : [];
    const spare = [...entries.keys()].filter((key) => key !== id);
    while (spare.length >= maxEntries) stale.push(spare.shift()!);
    const dropped = stale.map(drop);
    const abort = new AbortController();
    const file = path.join(dir, `${randomBytes(18).toString('base64url')}.wav`);
    const entry: Entry = {
      stamp,
      file,
      abort,
      done: Promise.all(dropped).then(() =>
        decode(source, file, abort.signal, info),
      ),
    };
    entries.set(id, entry);
    try {
      await entry.done;
    } catch (error) {
      if (entries.get(id) === entry) entries.delete(id);
      throw error;
    }
    return entry;
  };

  const openDecoded = async (id: string, source: MediaSource) => {
    const entry = await decoded(id, source);
    if (!entry) return undefined;
    return open(entry.file, constants.O_RDONLY | constants.O_NOFOLLOW).catch(
      () => {
        throw new DecodeError('cancelled');
      },
    );
  };

  const retain = async (ids: readonly string[]) => {
    generation++;
    keep = new Set(ids);
    await Promise.all(
      [...entries.keys()].filter((id) => !keep.has(id)).map(drop),
    );
  };

  return {
    open: openDecoded,
    prepare: async (id, source) => {
      try {
        await decoded(id, source);
      } catch {
        // El fallo se avisa cuando se intente reproducir.
      }
    },
    retain,
    clear: () => retain([]),
    stop: async () => {
      stopped = true;
      await retain([]);
      await ready.catch(() => undefined);
      await rm(dir, { recursive: true, force: true });
    },
    destroySync: () => {
      stopped = true;
      for (const child of children) child.kill('SIGKILL');
      rmSync(dir, { recursive: true, force: true });
    },
  };
};

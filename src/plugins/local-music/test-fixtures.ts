// Ayudas solo para las pruebas: audios diminutos generados en código.
import { createHash } from 'node:crypto';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  lstat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

/** Importa en ejecución un módulo aún no escrito sin romper `typecheck`. */
export const load = <T>(name: string): Promise<T> =>
  import(`./${name}`) as Promise<T>;

export const tempDir = () => mkdtemp(path.join(tmpdir(), 'glassy-local-'));

export const put = async (
  root: string,
  relative: string,
  data: Uint8Array | string,
) => {
  const file = path.join(root, relative);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, data);
  return file;
};

const u32le = (value: number) => {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32LE(value);
  return buffer;
};
const u32be = (value: number) => {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32BE(value);
  return buffer;
};

export interface Tags {
  title: string;
  artist: string;
  album: string;
}

const riffChunk = (id: string, data: Buffer) =>
  Buffer.concat([
    Buffer.from(id),
    u32le(data.length),
    data,
    Buffer.alloc(data.length % 2),
  ]);

/** PCM mono de 16 bits a 8 kHz, con etiquetas RIFF INFO opcionales. */
export const wav = (seconds = 0.001, tags?: Tags) => {
  const fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(1, 0);
  fmt.writeUInt16LE(1, 2);
  fmt.writeUInt32LE(8000, 4);
  fmt.writeUInt32LE(16_000, 8);
  fmt.writeUInt16LE(2, 12);
  fmt.writeUInt16LE(16, 14);
  const info = tags
    ? riffChunk(
        'LIST',
        Buffer.concat([
          Buffer.from('INFO'),
          riffChunk('INAM', Buffer.from(`${tags.title}\0`)),
          riffChunk('IART', Buffer.from(`${tags.artist}\0`)),
          riffChunk('IPRD', Buffer.from(`${tags.album}\0`)),
        ]),
      )
    : Buffer.alloc(0);
  const body = Buffer.concat([
    Buffer.from('WAVE'),
    riffChunk('fmt ', fmt),
    info,
    riffChunk('data', Buffer.alloc(Math.round(seconds * 8000) * 2)),
  ]);
  return riffChunk('RIFF', body);
};

/** Tramas MPEG-1 Layer III de silencio (128 kbps, 44,1 kHz). */
export const mp3 = () => {
  const frame = Buffer.alloc(417);
  frame.set([0xff, 0xfb, 0x90, 0x00]);
  return Buffer.concat(Array.from({ length: 10 }, () => frame));
};

/** Solo STREAMINFO y VORBIS_COMMENT: 44,1 kHz, mono, 16 bits, 1 s. */
export const flac = (tags?: Tags) => {
  const info = Buffer.alloc(34);
  info.writeUInt16BE(4096, 0);
  info.writeUInt16BE(4096, 2);
  info.writeBigUInt64BE((44_100n << 44n) | (15n << 36n) | 44_100n, 10);
  const comments = vorbisComments(tags);
  return Buffer.concat([
    Buffer.from('fLaC'),
    Buffer.from([0x00, 0, 0, 34]),
    info,
    Buffer.from([0x84, 0, 0, comments.length]),
    comments,
  ]);
};

const vorbisComments = (tags?: Tags) => {
  const list = tags
    ? [`TITLE=${tags.title}`, `ARTIST=${tags.artist}`, `ALBUM=${tags.album}`]
    : [];
  return Buffer.concat([
    u32le(4),
    Buffer.from('test'),
    u32le(list.length),
    ...list.flatMap((item) => [
      u32le(Buffer.byteLength(item)),
      Buffer.from(item),
    ]),
  ]);
};

const oggCrc = (data: Buffer) => {
  let crc = 0;
  for (const byte of data) {
    crc = (crc ^ (byte << 24)) >>> 0;
    for (let bit = 0; bit < 8; bit++) {
      crc = ((crc << 1) ^ (crc & 0x80_00_00_00 ? 0x04c11db7 : 0)) >>> 0;
    }
  }
  return crc;
};

const oggPage = (
  packet: Buffer,
  type: number,
  sequence: number,
  granule = 0,
) => {
  const header = Buffer.alloc(28);
  header.write('OggS', 0);
  header[5] = type;
  header.writeBigUInt64LE(BigInt(granule), 6);
  header.writeUInt32LE(1, 14);
  header.writeUInt32LE(sequence, 18);
  header[26] = 1;
  header[27] = packet.length;
  const page = Buffer.concat([header, packet]);
  page.writeUInt32LE(oggCrc(page), 22);
  return page;
};

export const oggVorbis = () => {
  const id = Buffer.alloc(30);
  id.write('\u0001vorbis', 0);
  id[11] = 1;
  id.writeUInt32LE(44_100, 12);
  id.writeUInt32LE(128_000, 20);
  id[28] = 0xb8;
  id[29] = 1;
  return Buffer.concat([
    oggPage(id, 2, 0),
    oggPage(
      Buffer.concat([
        Buffer.from('\u0003vorbis'),
        vorbisComments(),
        Buffer.from([1]),
      ]),
      0,
      1,
    ),
    oggPage(Buffer.alloc(32), 4, 2, 44_100),
  ]);
};

export const oggOpus = () => {
  const head = Buffer.alloc(19);
  head.write('OpusHead', 0);
  head[8] = 1;
  head[9] = 1;
  head.writeUInt32LE(48_000, 12);
  return Buffer.concat([
    oggPage(head, 2, 0),
    oggPage(Buffer.concat([Buffer.from('OpusTags'), vorbisComments()]), 0, 1),
    oggPage(Buffer.from([0xf8, 0xff, 0xfe]), 4, 2, 48_000),
  ]);
};

const atom = (type: string, ...children: Buffer[]) => {
  const body = Buffer.concat(children);
  return Buffer.concat([u32be(body.length + 8), Buffer.from(type), body]);
};

/** Contenedor MPEG-4 mínimo con una pista AAC declarada de 1 s. */
export const m4a = () => {
  const times = Buffer.concat([
    u32be(0),
    u32be(0),
    u32be(0),
    u32be(1000),
    u32be(1000),
  ]);
  const hdlr = Buffer.concat([
    u32be(0),
    u32be(0),
    Buffer.from('soun'),
    Buffer.alloc(13),
  ]);
  const mp4a = Buffer.alloc(28);
  mp4a.writeUInt16BE(1, 6);
  mp4a.writeUInt16BE(1, 16);
  mp4a.writeUInt16BE(16, 18);
  mp4a.writeUInt32BE(44_100 * 65_536, 24);
  return Buffer.concat([
    atom('ftyp', Buffer.from('M4A '), u32be(0), Buffer.from('M4A isom')),
    atom(
      'moov',
      atom('mvhd', times, Buffer.alloc(80)),
      atom(
        'trak',
        atom(
          'mdia',
          atom('mdhd', times, Buffer.alloc(4)),
          atom('hdlr', hdlr),
          atom(
            'minf',
            atom('stbl', atom('stsd', u32be(0), u32be(1), atom('mp4a', mp4a))),
          ),
        ),
      ),
    ),
    atom('mdat', Buffer.alloc(16)),
  ]);
};

/** sha256 y fecha de cada archivo del árbol, sin seguir enlaces. */
export const snapshot = async (root: string) => {
  const result: Record<string, string> = {};
  for (const name of [...(await readdir(root, { recursive: true }))].sort()) {
    const file = path.join(root, name);
    const stat = await lstat(file);
    const hash = stat.isFile()
      ? createHash('sha256')
          .update(await readFile(file))
          .digest('hex')
      : '';
    result[name] = `${hash}:${stat.mtimeMs}:${stat.size}`;
  }
  return result;
};

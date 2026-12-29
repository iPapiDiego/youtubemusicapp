// Ayudas solo para las pruebas: AIFF, APE y WMA protegido generados en código.
import { execFileSync } from 'node:child_process';
import { chmod, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { tempDir } from './test-fixtures';

const chunk = (id: string, data: Buffer) => {
  const size = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  return Buffer.concat([
    Buffer.from(id),
    size,
    data,
    Buffer.alloc(data.length % 2),
  ]);
};

/** PCM mono de 16 bits a 8 kHz. */
export const aiff = (seconds = 1) => {
  const frames = Math.round(seconds * 8000);
  const comm = Buffer.alloc(18);
  comm.writeInt16BE(1, 0);
  comm.writeUInt32BE(frames, 2);
  comm.writeInt16BE(16, 6);
  // 8000 en coma extendida de 80 bits.
  comm.writeUInt16BE(0x40_0b, 8);
  comm.writeUInt32BE(0xfa_00_00_00, 10);
  const pcm = Buffer.alloc(frames * 2);
  for (let i = 0; i < frames; i++)
    pcm.writeInt16BE(Math.round(Math.sin(i / 3) * 8000), i * 2);
  // SSND empieza con desplazamiento y tamaño de bloque, ambos a cero.
  const data = Buffer.concat([Buffer.alloc(8), pcm]);
  return chunk(
    'FORM',
    Buffer.concat([
      Buffer.from('AIFF'),
      chunk('COMM', comm),
      chunk('SSND', data),
    ]),
  );
};

/**
 * Monkey's Audio 3.99 estéreo con tramas marcadas como silencio: FFmpeg las
 * decodifica sin datos comprimidos. No prueba audio APE real.
 */
export const silentApe = (seconds = 3) => {
  const rate = 44_100;
  const frameBytes = 32;
  const descriptor = Buffer.alloc(52);
  descriptor.write('MAC ', 0);
  descriptor.writeUInt16LE(3990, 4);
  descriptor.writeUInt32LE(52, 8);
  descriptor.writeUInt32LE(24, 12);
  descriptor.writeUInt32LE(seconds * 4, 16);
  descriptor.writeUInt32LE(seconds * frameBytes, 24);
  const header = Buffer.alloc(24);
  header.writeUInt16LE(2000, 0);
  header.writeUInt32LE(rate, 4);
  header.writeUInt32LE(rate, 8);
  header.writeUInt32LE(seconds, 12);
  header.writeUInt16LE(16, 16);
  header.writeUInt16LE(2, 18);
  header.writeUInt32LE(rate, 20);
  const seektable = Buffer.alloc(seconds * 4);
  const first = 52 + 24 + seektable.length;
  const frames = Array.from({ length: seconds }, (_, i) => {
    const offset = i * frameBytes;
    seektable.writeUInt32LE(first + offset, i * 4);
    const frame = Buffer.alloc(frameBytes);
    frame.writeUInt32LE(0x80_00_00_00, 0);
    frame.writeUInt32LE(3, 4);
    return frame;
  });
  return Buffer.concat([descriptor, header, seektable, ...frames]);
};

export const ASF_HEADER = Buffer.from(
  '3026b2758e66cf11a6d900aa0062ce6c',
  'hex',
);
const ASF_ENCRYPTION = Buffer.from('fbb3112223bdd211b4b700a0c955fc6e', 'hex');

/** Cabecera ASF con el objeto de cifrado de contenido (WMA protegido). */
export const protectedWma = () => {
  const size = (value: number) => {
    const buffer = Buffer.alloc(8);
    buffer.writeBigUInt64LE(BigInt(value));
    return buffer;
  };
  const encryption = Buffer.concat([
    ASF_ENCRYPTION,
    size(40),
    Buffer.alloc(16),
  ]);
  return Buffer.concat([
    ASF_HEADER,
    size(30 + encryption.length),
    Buffer.from([1, 0, 0, 0, 1, 2]),
    encryption,
  ]);
};

/** Sustituto de FFmpeg: un guion de sh, sin shell intermedia al lanzarlo. */
export const canEncode = (ffmpeg: string | undefined) =>
  Boolean(ffmpeg) &&
  execFileSync(ffmpeg!, ['-hide_banner', '-encoders'], {
    encoding: 'utf8',
  }).includes('wmav2');

export const fakeBinary = async (body: string) => {
  const file = path.join(await tempDir(), 'ffmpeg');
  await writeFile(file, `#!/bin/sh\n${body}\n`);
  await chmod(file, 0o755);
  return file;
};

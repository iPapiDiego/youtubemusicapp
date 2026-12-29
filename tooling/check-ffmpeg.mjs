// Comprueba el FFmpeg que va dentro del paquete. Falla si no es el nuestro.
// Uso: node tooling/check-ffmpeg.mjs <binario> <mac|linux> <arm64|x64>
import { execFileSync } from 'node:child_process';
import { constants } from 'node:fs';
import {
  access,
  mkdtemp,
  open,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const DECODERS = [
  'wmav1',
  'wmav2',
  'wmapro',
  'wmalossless',
  'wmavoice',
  'alac',
  'ape',
  'pcm_s16be',
  'pcm_s16le',
  'pcm_s24be',
];
const DEMUXERS = ['asf', 'aiff', 'ape', 'mov'];
const FILES = ['COPYING.LGPLv2.1', 'LICENSE.md', 'BUILD.txt'];

/** Arquitectura según la cabecera Mach-O o ELF. */
const architecture = async (binary) => {
  const file = await open(binary, 'r');
  try {
    const head = Buffer.alloc(20);
    await file.read(head, 0, 20, 0);
    if (head.readUInt32LE(0) === 0xfeedfacf) {
      const cpu = head.readUInt32LE(4);
      return {
        os: 'mac',
        arch: { 0x0100000c: 'arm64', 0x01000007: 'x64' }[cpu],
      };
    }
    if (head.toString('latin1', 0, 4) === '\x7fELF')
      return {
        os: 'linux',
        arch: { 0xb7: 'arm64', 0x3e: 'x64' }[head.readUInt16LE(18)],
      };
    return {};
  } finally {
    await file.close();
  }
};

const aiff = () => {
  const chunk = (id, data) => {
    const size = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    return Buffer.concat([Buffer.from(id), size, data]);
  };
  const comm = Buffer.alloc(18);
  comm.writeInt16BE(1, 0);
  comm.writeUInt32BE(8000, 2);
  comm.writeInt16BE(16, 6);
  comm.writeUInt16BE(0x400b, 8);
  comm.writeUInt32BE(0xfa000000, 10);
  return chunk(
    'FORM',
    Buffer.concat([
      Buffer.from('AIFF'),
      chunk('COMM', comm),
      chunk('SSND', Buffer.alloc(8 + 16_000)),
    ]),
  );
};

/** Decodifica como lo hace la app: entrada y salida por descriptor. */
const decodes = async (binary) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'check-ffmpeg-'));
  try {
    await writeFile(path.join(dir, 'in.aiff'), aiff());
    const input = await open(path.join(dir, 'in.aiff'), 'r');
    const output = await open(path.join(dir, 'out.wav'), 'w');
    try {
      execFileSync(
        binary,
        [
          ...['-nostdin', '-hide_banner', '-loglevel', 'error'],
          ...[
            '-protocol_whitelist',
            'fd',
            '-f',
            'aiff',
            '-fd',
            '0',
            '-i',
            'fd:',
          ],
          ...['-c:a', 'pcm_s16le', '-f', 'wav', '-fd', '1', 'fd:'],
        ],
        { stdio: [input.fd, output.fd, 'inherit'], timeout: 30_000 },
      );
    } finally {
      await input.close();
      await output.close();
    }
    return (await readFile(path.join(dir, 'out.wav'))).length > 16_000;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};

export const checkFfmpeg = async (binary, os, arch) => {
  const fail = (message) => {
    throw new Error(`FFmpeg (${binary}): ${message}`);
  };
  await access(binary, constants.X_OK).catch(() =>
    fail('falta o no es ejecutable (scripts/build-ffmpeg.sh)'),
  );
  const found = await architecture(binary);
  if (found.os !== os || found.arch !== arch)
    fail(`es ${found.os}-${found.arch}, se esperaba ${os}-${arch}`);
  const run = (option) =>
    execFileSync(binary, ['-hide_banner', option], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 30_000,
    });
  const config = run('-buildconf');
  for (const flag of ['--enable-gpl', '--enable-nonfree'])
    if (config.includes(flag)) fail(`compilado con ${flag}`);
  const names = (text) =>
    new Set(
      text.split('\n').flatMap((line) => {
        const match = /^\s*[A-Z.]+\s+(\S+)/.exec(line);
        return match ? match[1].split(',') : [];
      }),
    );
  const decoders = names(run('-decoders'));
  const demuxers = names(run('-demuxers'));
  for (const name of DECODERS)
    if (!decoders.has(name)) fail(`falta el decodificador ${name}`);
  for (const name of DEMUXERS)
    if (!demuxers.has(name)) fail(`falta el demuxer ${name}`);
  const protocols = run('-protocols')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.endsWith(':'));
  const extra = protocols.filter((name) => name !== 'fd' && name !== 'pipe');
  if (extra.length) fail(`protocolos de más: ${extra.join(' ')}`);
  for (const name of FILES)
    await access(path.join(path.dirname(binary), name)).catch(() =>
      fail(`falta ${name} junto al binario`),
    );
  if (!(await decodes(binary))) fail('no decodifica');
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [binary, os, arch] = process.argv.slice(2);
  await checkFfmpeg(path.resolve(binary), os, arch);
  console.log(`FFmpeg correcto: ${os}-${arch}`);
}

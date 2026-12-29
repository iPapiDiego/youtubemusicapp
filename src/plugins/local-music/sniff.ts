import type { FileHandle } from 'node:fs/promises';

export type Container = 'asf' | 'aiff' | 'ape' | 'mp4' | 'other';

const ASF_HEADER = Buffer.from('3026b2758e66cf11a6d900aa0062ce6c', 'hex');
// Objetos de cifrado de contenido de ASF (DRM): básico, extendido y avanzado.
const ASF_ENCRYPTION = [
  'fbb3112223bdd211b4b700a0c955fc6e',
  '14e68a292226174cb935dae07ee9289c',
  '338505438169e6499b74ad12cb86d58c',
].map((guid) => Buffer.from(guid, 'hex'));
const MAX_ASF_HEADER = 8 * 1024 * 1024;

const read = async (file: FileHandle, length: number, position: number) => {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await file.read(buffer, 0, length, position);
  return buffer.subarray(0, bytesRead);
};

/** El contenedor según los primeros bytes; la extensión no cuenta. */
export const sniffContainer = async (file: FileHandle): Promise<Container> => {
  let head = await read(file, 16, 0);
  // Algunos APE llevan una etiqueta ID3v2 delante.
  if (head.length >= 10 && head.toString('latin1', 0, 3) === 'ID3') {
    const size =
      ((head[6] & 0x7f) << 21) |
      ((head[7] & 0x7f) << 14) |
      ((head[8] & 0x7f) << 7) |
      (head[9] & 0x7f);
    head = await read(file, 16, 10 + size + (head[5] & 0x10 ? 10 : 0));
  }
  const text = head.toString('latin1');
  if (head.length >= 16 && head.equals(ASF_HEADER)) return 'asf';
  if (text.startsWith('FORM') && /^AIF[FC]/.test(text.slice(8))) return 'aiff';
  if (text.startsWith('MAC ')) return 'ape';
  if (text.slice(4, 8) === 'ftyp') return 'mp4';
  return 'other';
};

/** Solo para archivos que ya son ASF: WMA protegido. */
export const isProtectedAsf = async (file: FileHandle): Promise<boolean> => {
  const start = await read(file, 24, 0);
  if (start.length < 24) return false;
  const size = Math.min(Number(start.readBigUInt64LE(16)), MAX_ASF_HEADER);
  const header = await read(file, size, 0);
  return ASF_ENCRYPTION.some((guid) => header.includes(guid));
};

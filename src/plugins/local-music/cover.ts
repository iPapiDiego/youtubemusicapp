import { parseAuthorizedFile } from './authorized-file';

import type { MediaSource } from './types';

export const MAX_COVER_BYTES = 4 * 1024 * 1024;

export const imageMime = (data: Uint8Array): string | undefined => {
  if (
    data.length >= 3 &&
    data[0] === 0xff &&
    data[1] === 0xd8 &&
    data[2] === 0xff
  )
    return 'image/jpeg';
  if (
    data.length >= 8 &&
    [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => data[i] === v)
  )
    return 'image/png';
  if (
    data.length >= 12 &&
    String.fromCharCode(...data.subarray(0, 4)) === 'RIFF' &&
    String.fromCharCode(...data.subarray(8, 12)) === 'WEBP'
  )
    return 'image/webp';
  return undefined;
};

export const readCover = async (
  source: MediaSource,
  signal?: AbortSignal,
): Promise<{ bytes: Uint8Array; mime: string } | undefined> => {
  try {
    const metadata = await parseAuthorizedFile(
      source,
      { maxMemoryAllocation: MAX_COVER_BYTES },
      signal,
    );
    for (const picture of metadata.common.picture ?? []) {
      const mime = imageMime(picture.data);
      if (
        mime &&
        picture.data.byteLength <= MAX_COVER_BYTES &&
        picture.format.toLowerCase() === mime
      )
        return { bytes: picture.data, mime };
    }
  } catch {
    // Invalid or oversized embedded artwork is treated as absent.
  }
  return undefined;
};

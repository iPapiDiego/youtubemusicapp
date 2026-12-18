/**
 * The ArrayBuffer to hand to `decodeAudioData` for `bytes`, which detaches
 * (empties) whatever it receives.
 *
 * The bytes the type-2 engine decodes arrive over IPC as a fresh copy owned
 * by the renderer and are never read again, so when the view covers its whole
 * (non-shared) ArrayBuffer that buffer is handed over as is. Any other view —
 * a sub-range, a SharedArrayBuffer (which cannot be detached or decoded) or an
 * already-detached buffer — gets a private copy of exactly its own bytes, so
 * neighbouring bytes of a larger buffer are never exposed to the decoder.
 */
export const toDecodableBuffer = (bytes: Uint8Array): ArrayBuffer => {
  const { buffer, byteOffset, byteLength } = bytes;
  // Empty also covers a detached buffer, which cannot be read or copied
  if (byteLength === 0) return new ArrayBuffer(0);
  if (
    byteOffset === 0 &&
    Object.prototype.toString.call(buffer) === '[object ArrayBuffer]' &&
    byteLength === buffer.byteLength
  ) {
    return buffer as ArrayBuffer;
  }
  const copy = new ArrayBuffer(byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
};

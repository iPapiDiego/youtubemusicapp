import { expect, test } from '@playwright/test';

import { toDecodableBuffer } from './decode-buffer';

test('a view over a whole ArrayBuffer is handed over without copying', () => {
  const bytes = new Uint8Array([1, 2, 3, 4]);

  const result = toDecodableBuffer(bytes);

  expect(result).toBe(bytes.buffer);
  expect(Array.from(new Uint8Array(result))).toEqual([1, 2, 3, 4]);
});

test('a partial view is copied and never leaks the bytes around it', () => {
  const backing = new Uint8Array([9, 9, 1, 2, 3, 9, 9]);
  const view = backing.subarray(2, 5);

  const result = toDecodableBuffer(view);

  expect(result).not.toBe(backing.buffer);
  expect(result.byteLength).toBe(3);
  expect(Array.from(new Uint8Array(result))).toEqual([1, 2, 3]);
});

test('a view with an offset but reaching the end is still copied', () => {
  const backing = new Uint8Array([9, 1, 2]);

  const result = toDecodableBuffer(backing.subarray(1));

  expect(result).not.toBe(backing.buffer);
  expect(Array.from(new Uint8Array(result))).toEqual([1, 2]);
});

test('a view shorter than its buffer at offset 0 is copied', () => {
  const backing = new Uint8Array([1, 2, 3, 9]);

  const result = toDecodableBuffer(backing.subarray(0, 3));

  expect(result).not.toBe(backing.buffer);
  expect(Array.from(new Uint8Array(result))).toEqual([1, 2, 3]);
});

test('decodeAudioData detaching the result leaves the original intact when copied', () => {
  const backing = new Uint8Array([9, 1, 2, 9]);
  const result = toDecodableBuffer(backing.subarray(1, 3));

  structuredClone(result, { transfer: [result] });

  expect(result.byteLength).toBe(0);
  expect(Array.from(backing)).toEqual([9, 1, 2, 9]);
});

test('a SharedArrayBuffer is copied into a detachable ArrayBuffer', () => {
  const shared = new SharedArrayBuffer(4);
  new Uint8Array(shared).set([5, 6, 7, 8]);

  const result = toDecodableBuffer(new Uint8Array(shared));

  expect(result).toBeInstanceOf(ArrayBuffer);
  expect(result).not.toBe(shared);
  expect(Array.from(new Uint8Array(result))).toEqual([5, 6, 7, 8]);
  expect(Array.from(new Uint8Array(shared))).toEqual([5, 6, 7, 8]);
});

test('an already detached buffer yields an empty buffer', () => {
  const bytes = new Uint8Array([1, 2, 3]);
  structuredClone(bytes.buffer, { transfer: [bytes.buffer] });

  const result = toDecodableBuffer(bytes);

  expect(result).toBeInstanceOf(ArrayBuffer);
  expect(result.byteLength).toBe(0);
});

test('an empty view yields an empty buffer', () => {
  const result = toDecodableBuffer(new Uint8Array(0));

  expect(result.byteLength).toBe(0);
});

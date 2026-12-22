import { expect, test } from '@playwright/test';

import { pickNewest } from './changelog-pick';

const payload = (...versions: string[]) => ({
  entries: versions.map((version) => ({ version })),
});

test('gana el snapshot si es más nuevo que la caché o la descarga', () => {
  const snapshot = payload('4.10.0');
  expect(pickNewest(snapshot, payload('4.9.9'))).toBe(snapshot);
});

test('gana la candidata si es igual o más nueva', () => {
  const same = payload('4.6.4');
  const newer = payload('v4.7.0');
  expect(pickNewest(payload('4.6.4'), same)).toBe(same);
  expect(pickNewest(payload('4.6.4'), newer)).toBe(newer);
});

test('una versión estable supera a su beta', () => {
  const snapshot = payload('4.7.0');
  expect(pickNewest(snapshot, payload('4.7.0-beta'))).toBe(snapshot);
});

test('sin candidata se usa el snapshot', () => {
  const snapshot = payload('4.6.4');
  expect(pickNewest(snapshot, null)).toBe(snapshot);
});

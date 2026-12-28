import { expect, test } from '@playwright/test';

import { shouldAttemptType2, transitionMode } from './transition-mode';

test('type 2 waits for a usable handoff instead of advancing without a copy', () => {
  expect(transitionMode(2, false)).toBe('wait');
  expect(transitionMode(2, true)).toBe('precise');
});

test('type 1 keeps its existing transition path', () => {
  expect(transitionMode(1, false)).toBe('legacy');
});

test('a rejected handoff is not retried until the song changes or seeks back', () => {
  const rejection = { trackId: 'one', position: 112 };
  expect(shouldAttemptType2(rejection, 'one', 113)).toBe(false);
  expect(shouldAttemptType2(rejection, 'one', 112)).toBe(false);
  expect(shouldAttemptType2(rejection, 'one', 100)).toBe(true);
  expect(shouldAttemptType2(rejection, 'two', 113)).toBe(true);
});

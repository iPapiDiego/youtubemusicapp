import { expect, test } from '@playwright/test';

import { createMediaHandler } from './media-protocol';

test('no resuelve URLs con query, credenciales u otro host', async () => {
  let calls = 0;
  const handler = createMediaHandler({
    resolve: () => {
      calls++;
      return Promise.resolve(undefined);
    },
  });
  for (const url of [
    'glassy-local://track/song?private=1',
    'glassy-local://other/song',
    'glassy-local://track/song%2fother',
  ]) {
    expect((await handler(new Request(url))).status).toBe(404);
  }
  expect(() => new Request('glassy-local://user@track/song')).toThrow();
  expect(calls).toBe(0);
});

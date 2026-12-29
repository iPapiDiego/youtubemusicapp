import { expect, test } from '@playwright/test';

import { readCover, MAX_COVER_BYTES } from './cover';
import { createLimitedProtocol } from './limited-protocol';
import { mp3, put, tempDir } from './test-fixtures';

const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
const tagged = (mime: string, picture: Buffer) => {
  const body = Buffer.concat([
    Buffer.from([0]),
    Buffer.from(`${mime}\0`),
    Buffer.from([3, 0]),
    picture,
  ]);
  const frame = Buffer.alloc(10);
  frame.write('APIC');
  frame.writeUInt32BE(body.length, 4);
  const length = frame.length + body.length;
  const header = Buffer.from([
    0x49,
    0x44,
    0x33,
    3,
    0,
    0,
    (length >> 21) & 127,
    (length >> 14) & 127,
    (length >> 7) & 127,
    length & 127,
  ]);
  return Buffer.concat([header, frame, body, mp3()]);
};

test('cover retrieval checks actual bytes, declared type and allocation cap', async () => {
  const root = await tempDir();
  const good = await put(root, 'good.mp3', tagged('image/png', png));
  const forged = await put(
    root,
    'forged.mp3',
    tagged('image/png', Buffer.from('<svg/>')),
  );
  const mismatch = await put(root, 'mismatch.mp3', tagged('image/jpeg', png));
  const large = await put(
    root,
    'large.mp3',
    tagged('image/png', Buffer.concat([png, Buffer.alloc(MAX_COVER_BYTES)])),
  );
  expect(await readCover({ root, path: good })).toMatchObject({
    mime: 'image/png',
    bytes: png,
  });
  for (const file of [forged, mismatch, large])
    expect(await readCover({ root, path: file })).toBeUndefined();
  const handler = createLimitedProtocol((id) =>
    Promise.resolve(
      id === 'abcdefghijklmnop' ? { root, path: good } : undefined,
    ),
  );
  const response = await handler.handle(
    new Request('glassy-local://cover/abcdefghijklmnop', {
      headers: { Origin: 'https://music.youtube.com' },
    }),
  );
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('image/png');
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('access-control-allow-origin')).toBe(
    'https://music.youtube.com',
  );
  expect(Buffer.from(await response.arrayBuffer())).toEqual(png);
  await handler.stop();
});

test('limits active streams and releases capacity when canceled or stopped', async () => {
  const root = await tempDir();
  const file = await put(root, 'large.mp3', Buffer.alloc(8 * 1024 * 1024));
  const handler = createLimitedProtocol(
    () => Promise.resolve({ root, path: file }),
    1,
  );
  const request = () => new Request('glassy-local://track/abcdefghijklmnop');
  const first = await handler.handle(request());
  expect(first.status).toBe(200);
  expect(first.headers.get('cache-control')).toBe('no-store');
  expect((await handler.handle(request())).status).toBe(503);
  await first.body!.cancel();
  const second = await handler.handle(request());
  expect(second.status).toBe(200);
  await handler.cancelActive();
  const third = await handler.handle(request());
  expect(third.status).toBe(200);
  await handler.stop();
  expect((await handler.handle(request())).status).toBe(503);
});

test('stopping waits for an in-flight lookup and closes its response', async () => {
  const root = await tempDir();
  const file = await put(root, 'a.mp3', mp3());
  let finish!: (value: { root: string; path: string }) => void;
  const source = new Promise<{ root: string; path: string }>((resolve) => {
    finish = resolve;
  });
  const handler = createLimitedProtocol(() => source, 1);
  const response = handler.handle(
    new Request('glassy-local://track/abcdefghijklmnop'),
  );
  let stopped = false;
  const stop = handler.stop().then(() => {
    stopped = true;
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(stopped).toBe(false);
  finish({ root, path: file });
  expect((await response).status).toBe(503);
  await stop;
  expect(stopped).toBe(true);
});

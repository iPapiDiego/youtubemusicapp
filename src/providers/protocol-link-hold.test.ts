import { expect, test } from '@playwright/test';

import { createProtocolInbox } from './protocol-link';

test('hold: el enlace espera al siguiente ready y no repite lo entregado', () => {
  const inbox = createProtocolInbox();
  const calls: string[] = [];
  const handler = (command: string) => {
    calls.push(command);
  };

  inbox.receive('youtubemusic://play');
  inbox.ready(handler);
  inbox.hold();
  inbox.receive('youtubemusic://pause');
  expect(calls).toEqual(['play']);

  inbox.ready(handler);
  expect(calls).toEqual(['play', 'pause']);
});

import { expect, test } from '@playwright/test';

import {
  createProtocolInbox,
  findProtocolLink,
  parseProtocolLink,
} from './protocol-link';

const collect = () => {
  const calls: string[][] = [];
  const handler = (command: string, ...args: string[]) => {
    calls.push([command, ...args]);
  };
  return { calls, handler };
};

test.describe('findProtocolLink', () => {
  test('devuelve el primer argumento con el esquema', () => {
    expect(
      findProtocolLink([
        '/opt/app',
        '--flag',
        'youtubemusic://play',
        'youtubemusic://pause',
      ]),
    ).toBe('youtubemusic://play');
  });

  test('sin enlace devuelve undefined', () => {
    expect(findProtocolLink([])).toBeUndefined();
    expect(
      findProtocolLink([
        '/opt/app',
        'https://music.youtube.com',
        '--url=youtubemusic://play',
      ]),
    ).toBeUndefined();
  });
});

test.describe('parseProtocolLink', () => {
  test('quita el esquema y la barra final', () => {
    expect(parseProtocolLink('youtubemusic://play/')).toEqual({
      command: 'play',
      args: [],
    });
    expect(parseProtocolLink('youtubemusic://next')).toEqual({
      command: 'next',
      args: [],
    });
  });

  test('decodifica y separa los argumentos por espacios', () => {
    expect(parseProtocolLink('youtubemusic://seekTo%2030/')).toEqual({
      command: 'seekTo',
      args: ['30'],
    });
  });

  test('devuelve null sin lanzar si el enlace no vale', () => {
    for (const uri of [
      'https://play',
      'play',
      '',
      'youtubemusic://',
      'youtubemusic://%E0%A4%A',
    ]) {
      expect(parseProtocolLink(uri), uri).toBeNull();
    }
  });
});

test.describe('createProtocolInbox', () => {
  test('C1: guarda el enlace previo a ready y lo entrega una vez', () => {
    const inbox = createProtocolInbox();
    const { calls, handler } = collect();
    inbox.receive('youtubemusic://seekTo%2030/');
    expect(calls).toEqual([]);
    inbox.ready(handler);
    expect(calls).toEqual([['seekTo', '30']]);
    inbox.ready(handler);
    expect(calls).toEqual([['seekTo', '30']]);
  });

  test('C2: entrega en orden y descarta los más viejos a partir de 10', () => {
    const inbox = createProtocolInbox();
    const { calls, handler } = collect();
    for (let i = 1; i <= 12; i++) {
      inbox.receive(`youtubemusic://seekTo%20${i}`);
    }
    inbox.ready(handler);
    expect(calls).toEqual(
      Array.from({ length: 10 }, (_, i) => ['seekTo', String(i + 3)]),
    );
  });

  test('C3: tras ready entrega al momento', () => {
    const inbox = createProtocolInbox();
    const { calls, handler } = collect();
    inbox.ready(handler);
    inbox.receive('youtubemusic://play');
    expect(calls).toEqual([['play']]);
  });

  test('C4: un enlace inválido se ignora y no bloquea los siguientes', () => {
    const inbox = createProtocolInbox();
    const { calls, handler } = collect();
    inbox.receive('youtubemusic://%E0%A4%A');
    inbox.receive('youtubemusic://play');
    inbox.ready(handler);
    inbox.receive('https://example.com');
    inbox.receive('youtubemusic://pause');
    expect(calls).toEqual([['play'], ['pause']]);
  });

  test('C5: otro ready cambia el handler sin repetir lo entregado', () => {
    const inbox = createProtocolInbox();
    const first = collect();
    const second = collect();
    inbox.receive('youtubemusic://play');
    inbox.ready(first.handler);
    inbox.ready(second.handler);
    inbox.receive('youtubemusic://pause');
    expect(first.calls).toEqual([['play']]);
    expect(second.calls).toEqual([['pause']]);
  });
});

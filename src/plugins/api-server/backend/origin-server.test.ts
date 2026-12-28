import { createServer, request } from 'node:http';

import { serve, upgradeWebSocket } from '@hono/node-server';
import { expect, test } from '@playwright/test';
import { Hono } from 'hono';
import { WebSocket, WebSocketServer } from 'ws';

import { createOriginGuard } from './origin-policy';

import type { AddressInfo } from 'node:net';

// Servidor real, sin Electron: la subida a WebSocket no pasa por app.request().
const start = async () => {
  const reached: string[] = [];
  const allowedOrigins: string[] = [];
  const app = new Hono();
  app.use(
    '*',
    createOriginGuard({ allowedOrigins, listenHostname: '127.0.0.1' }),
  );
  app.get('/song', (ctx) => {
    reached.push('song');
    return ctx.text('ok');
  });
  app.get(
    '/ws',
    upgradeWebSocket(() => ({
      onOpen(_, ws) {
        reached.push('ws');
        ws.send('hola');
      },
    })),
  );

  const server = serve({
    fetch: app.fetch.bind(app),
    port: 0,
    hostname: '127.0.0.1',
    createServer,
    websocket: { server: new WebSocketServer({ noServer: true }) },
  });
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    port,
    reached,
    allowedOrigins,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
};

// fetch no deja fijar Host, por eso se usa node:http.
const get = (port: number, headers: Record<string, string> = {}) =>
  new Promise<number>((resolve, reject) => {
    request({ host: '127.0.0.1', port, path: '/song', headers }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    })
      .on('error', reject)
      .end();
  });

/** Primer mensaje recibido, o el código HTTP con el que se rechazó la subida. */
const connect = (port: number, origin?: string) =>
  new Promise<string | number>((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`, { origin });
    socket.on('message', (data) => {
      resolve((data as Buffer).toString());
      socket.close();
    });
    socket.on('unexpected-response', (req, res) => {
      resolve(res.statusCode ?? 0);
      req.destroy();
    });
    socket.on('error', reject);
  });

test('servidor real: un origen ajeno recibe 403 en HTTP y en WebSocket', async () => {
  const server = await start();
  try {
    for (const origin of ['https://evil.com', 'null']) {
      expect(await get(server.port, { Origin: origin })).toBe(403);
      expect(await connect(server.port, origin)).toBe(403);
    }
    expect(await get(server.port, { Host: 'evil.com' })).toBe(403);
    expect(server.reached).toEqual([]);
  } finally {
    await server.close();
  }
});

test('servidor real: sin Origin y desde este equipo funciona', async () => {
  const server = await start();
  try {
    expect(await get(server.port)).toBe(200);
    expect(await connect(server.port)).toBe('hola');
    expect(await connect(server.port, 'http://localhost:3000')).toBe('hola');
    expect(server.reached).toEqual(['song', 'ws', 'ws']);
  } finally {
    await server.close();
  }
});

test('servidor real: la lista permitida vale también para WebSocket', async () => {
  const server = await start();
  try {
    expect(await connect(server.port, 'https://remoto.example')).toBe(403);
    server.allowedOrigins.push('https://remoto.example');
    expect(await connect(server.port, 'https://remoto.example')).toBe('hola');
  } finally {
    await server.close();
  }
});

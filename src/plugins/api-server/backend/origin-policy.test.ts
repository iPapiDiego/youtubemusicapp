import { expect, test } from '@playwright/test';
import { Hono } from 'hono';

import {
  createOriginGuard,
  isAllowedHost,
  isAllowedOrigin,
} from './origin-policy';

const HOST = '127.0.0.1:26538';

test('sin Origin se permite', () => {
  expect(isAllowedOrigin(undefined, HOST, [])).toBe(true);
});

test('se permiten los orígenes de este equipo en cualquier puerto', () => {
  for (const origin of [
    'http://localhost',
    'http://localhost:3000',
    'https://localhost:8443',
    'http://127.0.0.1:5500',
    'https://127.0.0.1',
    'http://[::1]',
    'http://[::1]:8080',
  ]) {
    expect(isAllowedOrigin(origin, HOST, []), origin).toBe(true);
  }
});

test('se permite el mismo origen que Host (swagger)', () => {
  for (const origin of [
    'http://192.168.1.5:26538',
    'https://192.168.1.5:26538',
  ]) {
    expect(isAllowedOrigin(origin, '192.168.1.5:26538', []), origin).toBe(true);
  }
});

test('la lista permitida compara el origen exacto', () => {
  const list = ['https://remoto.example'];
  expect(isAllowedOrigin('https://remoto.example', HOST, list)).toBe(true);
  for (const origin of [
    'http://remoto.example',
    'https://remoto.example:8443',
    'https://remoto.example.evil.com',
    'https://sub.remoto.example',
    'https://remoto.exampl',
  ]) {
    expect(isAllowedOrigin(origin, HOST, list), origin).toBe(false);
  }
});

test('se rechazan null, otras webs y orígenes inválidos', () => {
  for (const origin of [
    'null',
    '',
    '*',
    'localhost',
    'http://',
    'https://evil.com',
    'http://localhost.evil.com',
    'http://127.0.0.1.evil.com',
    'http://evillocalhost',
    'http://localhost@evil.com',
    'http://localhost:26538/ruta',
    'ftp://localhost',
    'file://',
    'chrome-extension://abcdef',
    'http://192.168.1.5:3000',
  ]) {
    expect(isAllowedOrigin(origin, '192.168.1.5:26538', []), origin).toBe(
      false,
    );
  }
});

test('en loopback solo se admite un Host de loopback', () => {
  for (const listen of ['127.0.0.1', 'localhost', '::1']) {
    for (const host of [
      'localhost',
      'localhost:26538',
      '127.0.0.1',
      '127.0.0.1:26538',
      '[::1]',
      '[::1]:26538',
    ]) {
      expect(isAllowedHost(host, listen), `${host} en ${listen}`).toBe(true);
    }
    for (const host of [
      undefined,
      '',
      'evil.com',
      'evil.com:26538',
      'localhost.evil.com:26538',
      '127.0.0.1.evil.com',
      'localhost@evil.com',
      'evil.com:127.0.0.1',
      '192.168.1.5:26538',
    ]) {
      expect(isAllowedHost(host, listen), `${host} en ${listen}`).toBe(false);
    }
  }
});

test('con otra dirección configurada no se restringe el Host', () => {
  for (const listen of ['0.0.0.0', '::', '192.168.1.5']) {
    expect(isAllowedHost('192.168.1.5:26538', listen), listen).toBe(true);
    expect(isAllowedHost('mi-equipo.local', listen), listen).toBe(true);
  }
});

const createApp = (listenHostname = '127.0.0.1') => {
  const reached: string[] = [];
  const app = new Hono();
  app.use(
    '*',
    createOriginGuard({
      allowedOrigins: ['https://remoto.example'],
      listenHostname,
    }),
  );
  app.on(['GET', 'POST'], ['/api/v1/song', '/api/v1/ws', '/auth/x'], (ctx) => {
    reached.push(ctx.req.path);
    return ctx.text('ok');
  });
  app.get('/api/v1/private', (ctx) => ctx.text('Unauthorized', 401));
  return { app, reached };
};

const blocked = [
  ['GET', '/api/v1/song', {}],
  ['POST', '/auth/x', {}],
  ['OPTIONS', '/api/v1/song', { 'Access-Control-Request-Method': 'POST' }],
  ['GET', '/api/v1/ws', { Upgrade: 'websocket', Connection: 'Upgrade' }],
] as const;

for (const [method, path, extra] of blocked) {
  test(`origen ajeno: 403 en ${method} ${path} sin llegar al handler`, async () => {
    const { app, reached } = createApp();
    for (const origin of ['https://evil.com', 'null']) {
      const res = await app.request(path, {
        method,
        headers: { ...extra, Host: HOST, Origin: origin },
      });
      expect(res.status).toBe(403);
      expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
      expect(
        res.headers.get('Access-Control-Allow-Private-Network'),
      ).toBeNull();
    }
    expect(reached).toEqual([]);
  });
}

const expectCors = (res: Response, origin: string) => {
  expect(res.headers.get('Access-Control-Allow-Origin')).toBe(origin);
  expect(res.headers.get('Vary')).toMatch(/\bOrigin\b/i);
  expect(res.headers.get('Access-Control-Allow-Private-Network')).toBe('true');
};

test('origen permitido: cabeceras CORS con ese origen exacto', async () => {
  const { app, reached } = createApp();
  for (const origin of [
    'http://localhost:3000',
    'https://remoto.example',
    `http://${HOST}`,
  ]) {
    const res = await app.request('/api/v1/song', {
      headers: { Host: HOST, Origin: origin },
    });
    expect(res.status).toBe(200);
    expectCors(res, origin);
  }
  expect(reached).toHaveLength(3);
});

test('origen permitido: las respuestas de error también llevan CORS', async () => {
  const { app } = createApp();
  const res = await app.request('/api/v1/private', {
    headers: { Host: HOST, Origin: 'http://localhost:3000' },
  });
  expect(res.status).toBe(401);
  expectCors(res, 'http://localhost:3000');
});

test('origen permitido: el preflight se responde sin llegar al handler', async () => {
  const { app, reached } = createApp();
  const res = await app.request('/api/v1/song', {
    method: 'OPTIONS',
    headers: {
      'Host': HOST,
      'Origin': 'https://remoto.example',
      'Access-Control-Request-Method': 'DELETE',
      'Access-Control-Request-Headers': 'authorization,content-type',
    },
  });
  expect(res.ok).toBe(true);
  expectCors(res, 'https://remoto.example');
  for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
    expect(res.headers.get('Access-Control-Allow-Methods')).toContain(method);
  }
  const allowHeaders = res.headers
    .get('Access-Control-Allow-Headers')
    ?.toLowerCase();
  expect(allowHeaders).toContain('authorization');
  expect(allowHeaders).toContain('content-type');
  expect(reached).toEqual([]);
});

test('sin Origin pasa como hoy y nunca responde con *', async () => {
  const { app, reached } = createApp();
  const res = await app.request('/api/v1/song', { headers: { Host: HOST } });
  expect(res.status).toBe(200);
  expect(await res.text()).toBe('ok');
  expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
  expect(res.headers.get('Access-Control-Allow-Private-Network')).toBeNull();
  expect(reached).toEqual(['/api/v1/song']);
});

test('Host no permitido: 403 aunque el Origin coincida (DNS rebinding)', async () => {
  const { app, reached } = createApp();
  for (const headers of <Record<string, string>[]>[
    { Host: 'evil.com:26538' },
    { Host: 'evil.com:26538', Origin: 'http://evil.com:26538' },
    { Host: 'evil.com:26538', Origin: 'http://localhost:3000' },
  ]) {
    const res = await app.request('/api/v1/song', { headers });
    expect(res.status, JSON.stringify(headers)).toBe(403);
  }
  expect(reached).toEqual([]);
});

test('escuchando en la red local se admite su Host', async () => {
  const { app } = createApp('0.0.0.0');
  const res = await app.request('/api/v1/song', {
    headers: { Host: '192.168.1.5:26538' },
  });
  expect(res.status).toBe(200);
});

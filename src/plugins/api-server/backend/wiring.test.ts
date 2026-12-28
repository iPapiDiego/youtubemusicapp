import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';

const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), 'utf8');

test('el servidor usa la guarda de origen y no el CORS abierto', () => {
  const main = read('./main.ts');
  expect(main).toContain('createOriginGuard(');
  expect(main).not.toContain('hono/cors');
  expect(main).not.toContain('Access-Control-Allow-Private-Network');
});

test('la ruta de autorización pasa por el aviso único', () => {
  expect(read('./routes/auth.ts')).toContain('createAuthPrompt(');
});
